-- ============================================================
-- Données du site OBD (serveur obd-backend sur Render)
-- À exécuter une fois dans Supabase › SQL Editor, puis mettre dans Render › Environment :
--   STORE_SUPABASE_URL  = l'URL du projet (https://xxxx.supabase.co)
--   STORE_SUPABASE_KEY  = sa clé publique (anon ou sb_publishable_…)
--   STORE_SECRET        = un mot de passe long (sinon le mot de passe atelier ADMIN_TOKEN sert)
--
-- Tout le store du serveur (voiture active, rapports appris, lectures des calculateurs,
-- adresses corrigées, alertes, historique, analyses IA) tient dans une ligne JSON.
-- Le serveur la lit au démarrage et la réécrit au plus toutes les 20 s, et à l'arrêt.
--
-- La table n'est pas lisible avec la clé publique : seulement par les deux fonctions,
-- avec le secret. Le premier appel enregistre l'empreinte du secret (SHA-256) ;
-- un autre secret est ensuite refusé. Pour changer de secret :
--   update public.obd_site_store set secret_hash = null where id = 'main';
-- puis redémarrer le service Render avec le nouveau secret.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.obd_site_store (
  id          TEXT PRIMARY KEY,
  data        JSONB NOT NULL,
  secret_hash TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLS active et aucune politique : clés anon / publishable sans accès direct à la table
ALTER TABLE public.obd_site_store ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.obd_site_store FROM anon, authenticated;

-- Lecture : {"data": …, "updated_at": …}, ou null si aucune copie
CREATE OR REPLACE FUNCTION public.obd_store_load(p_id TEXT, p_secret TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  h TEXT;
  r public.obd_site_store%ROWTYPE;
BEGIN
  IF p_secret IS NULL OR length(p_secret) < 8 THEN
    RAISE EXCEPTION 'obd_store: secret absent ou trop court' USING ERRCODE = '28000';
  END IF;
  h := encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');
  SELECT * INTO r FROM public.obd_site_store WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF r.secret_hash IS NULL THEN
    UPDATE public.obd_site_store SET secret_hash = h WHERE id = p_id;   -- secret remis à zéro : nouveau secret
  ELSIF r.secret_hash <> h THEN
    RAISE EXCEPTION 'obd_store: secret refusé' USING ERRCODE = '28000';
  END IF;
  RETURN jsonb_build_object('data', r.data, 'updated_at', r.updated_at);
END;
$$;

-- Écriture : remplace la copie, renvoie l'heure d'enregistrement
CREATE OR REPLACE FUNCTION public.obd_store_save(p_id TEXT, p_secret TEXT, p_data JSONB)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  h TEXT;
  t TIMESTAMPTZ := NOW();
  n INTEGER;
BEGIN
  IF p_secret IS NULL OR length(p_secret) < 8 THEN
    RAISE EXCEPTION 'obd_store: secret absent ou trop court' USING ERRCODE = '28000';
  END IF;
  IF p_id IS NULL OR p_id !~ '^[a-z0-9_-]{1,40}$' THEN
    RAISE EXCEPTION 'obd_store: identifiant invalide' USING ERRCODE = '22023';
  END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' THEN
    RAISE EXCEPTION 'obd_store: données invalides' USING ERRCODE = '22023';
  END IF;
  IF pg_column_size(p_data) > 5000000 THEN
    RAISE EXCEPTION 'obd_store: données trop grandes (5 Mo maximum)' USING ERRCODE = '54000';
  END IF;
  -- au plus 5 copies (un identifiant par serveur), pour qu'une clé publique ne remplisse pas la base
  IF NOT EXISTS (SELECT 1 FROM public.obd_site_store WHERE id = p_id)
     AND (SELECT count(*) FROM public.obd_site_store) >= 5 THEN
    RAISE EXCEPTION 'obd_store: trop de copies' USING ERRCODE = '54000';
  END IF;
  h := encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');
  INSERT INTO public.obd_site_store AS s (id, data, secret_hash, updated_at)
  VALUES (p_id, p_data, h, t)
  ON CONFLICT (id) DO UPDATE
    SET data = EXCLUDED.data, updated_at = t, secret_hash = COALESCE(s.secret_hash, EXCLUDED.secret_hash)
    WHERE s.secret_hash IS NULL OR s.secret_hash = EXCLUDED.secret_hash;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RAISE EXCEPTION 'obd_store: secret refusé' USING ERRCODE = '28000';
  END IF;
  RETURN t;
END;
$$;

REVOKE ALL ON FUNCTION public.obd_store_load(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.obd_store_save(TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.obd_store_load(TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.obd_store_save(TEXT, TEXT, JSONB) TO anon, authenticated, service_role;

-- Voir la copie : select id, updated_at, pg_column_size(data) as octets from public.obd_site_store;
