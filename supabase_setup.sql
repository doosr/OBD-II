-- ============================================================
-- OBD2 Diagnostic Pro — Schéma Supabase Complet
-- Exécuter dans Supabase SQL Editor: https://app.supabase.com
-- ============================================================

-- 1. Table des sessions de diagnostic (Historique complet + DTC)
CREATE TABLE IF NOT EXISTS public.obd_diagnostics (
  id              BIGSERIAL PRIMARY KEY,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  device_secret   TEXT DEFAULT 'dd3694e3-458d-49ad-adba-989c8268cbd7',
  
  -- Informations Véhicule
  vin             TEXT,
  make            TEXT,
  model           TEXT,
  year            TEXT,
  engine          TEXT,
  
  -- Données moteur au moment du diagnostic
  rpm             INTEGER DEFAULT 0,
  speed           INTEGER DEFAULT 0,
  temp            INTEGER DEFAULT 0,
  volt            NUMERIC(5,2) DEFAULT 0,
  engine_load     INTEGER DEFAULT 0,
  
  -- Codes défauts DTC et détails complets
  dtc_codes       JSONB DEFAULT '[]'::jsonb,
  dtc_count       INTEGER DEFAULT 0,
  
  -- Statut et protocole
  protocol        TEXT,
  cleared         BOOLEAN DEFAULT FALSE,
  cleared_at      TIMESTAMPTZ
);

-- Index pour accélérer les requêtes
CREATE INDEX IF NOT EXISTS idx_obd_diag_created ON public.obd_diagnostics(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_obd_diag_device ON public.obd_diagnostics(device_secret);
CREATE INDEX IF NOT EXISTS idx_obd_diag_vin ON public.obd_diagnostics(vin);

-- 2. Table des données de télémétrie en temps réel (Push périodique 30s)
CREATE TABLE IF NOT EXISTS public.obd_live_data (
  id              BIGSERIAL PRIMARY KEY,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  device_secret   TEXT,
  make            TEXT,
  model           TEXT,
  rpm             INTEGER,
  speed           INTEGER,
  temp            INTEGER,
  volt            NUMERIC(5,2),
  engine_load     INTEGER,
  map_kpa         INTEGER,
  stft            NUMERIC(6,2),
  ltft            NUMERIC(6,2),
  o2_voltage      NUMERIC(5,3),
  maf_grams       NUMERIC(7,2),
  fuel_level      INTEGER,
  protocol        TEXT,
  dtc_codes       JSONB DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_obd_live_created ON public.obd_live_data(created_at DESC);

-- 3. Fonction RPC pour push_obd_data
CREATE OR REPLACE FUNCTION public.push_obd_data(p_secret TEXT, p_data JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO public.obd_live_data (
    device_secret, make, model, rpm, speed, temp, volt, engine_load, 
    map_kpa, stft, ltft, o2_voltage, maf_grams, fuel_level, protocol, dtc_codes
  ) VALUES (
    p_secret,
    p_data->>'make', p_data->>'model',
    COALESCE((p_data->>'rpm')::INTEGER, 0),
    COALESCE((p_data->>'speed')::INTEGER, 0),
    COALESCE((p_data->>'temp')::INTEGER, 0),
    COALESCE((p_data->>'volt')::NUMERIC, 0),
    COALESCE((p_data->>'load')::INTEGER, 0),
    COALESCE((p_data->>'map')::INTEGER, 0),
    COALESCE((p_data->>'stft')::NUMERIC, 0),
    COALESCE((p_data->>'ltft')::NUMERIC, 0),
    COALESCE((p_data->>'o2')::NUMERIC, 0),
    COALESCE((p_data->>'maf')::NUMERIC, 0),
    COALESCE((p_data->>'fuel_level')::INTEGER, 0),
    p_data->>'protocol',
    COALESCE(p_data->'dtc', '[]'::JSONB)
  );
END;
$$;

-- 4. Activation RLS avec politiques publiques (Anon Key)
ALTER TABLE public.obd_diagnostics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obd_live_data ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_obd" ON public.obd_diagnostics;
CREATE POLICY "allow_all_obd" ON public.obd_diagnostics FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_live" ON public.obd_live_data;
CREATE POLICY "allow_all_live" ON public.obd_live_data FOR ALL USING (true) WITH CHECK (true);

-- 5. Vue pratique: Dernier diagnostic par véhicule / appareil
CREATE OR REPLACE VIEW public.obd_last_diagnostic AS
SELECT DISTINCT ON (device_secret)
  id, created_at, device_secret, vin, make, model, year, engine,
  rpm, speed, temp, volt, engine_load, dtc_codes, dtc_count, protocol, cleared
FROM public.obd_diagnostics
ORDER BY device_secret, created_at DESC;
