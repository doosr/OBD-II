# OBD-II Pro — boîtier ESP32 et application de diagnostic pour l'atelier

Un boîtier à brancher sur la prise OBD de la voiture, un serveur en ligne et une application web.
Dès qu'on branche le câble et qu'on met le contact, le boîtier lit tout seul le numéro de châssis
(VIN), les codes défaut de tous les calculateurs, le freeze frame, les moniteurs, les autotests du
mode 06 et les valeurs en direct. Il envoie ensuite ces données :

- à **Warsha**, le logiciel de gestion de l'atelier, chaque seconde quand le moteur tourne ;
- à **l'application web** (serveur sur Render), où un **diagnostic IA** explique la panne en français.

```
 Voiture ── prise OBD ── SparkFun OBD-II UART (câble)
                                   │
                                 ESP32  ── page locale (Wi-Fi « ESP32-OBD2 », 192.168.4.1)
                                   │  Wi-Fi Internet (box ou partage de connexion du téléphone)
                  ┌────────────────┴────────────────┐
                  ▼                                 ▼
     Warsha (Supabase rpc/push_obd_data)   Serveur obd-backend (Render)
     valeurs brutes, moteur tournant        ├─ application web (téléphone, PC)
                                            ├─ décodage VIN, base de codes défaut, mode 06
                                            └─ diagnostic IA (Groq)
```

---

## Les avantages pour l'atelier

- **Rien à lancer à la main.** On branche, on met le contact : VIN, défauts, freeze frame,
  moniteurs, mode 06 et analyse IA arrivent tout seuls dans l'application.
- **Pas besoin d'ordinateur.** Le boîtier se connecte au partage de connexion du téléphone, et
  l'application s'ouvre dans le navigateur du téléphone.
- **Toutes les voitures OBD.** CAN (voitures récentes), KWP2000 (Renault Symbol, Clio, Dacia…) et
  ISO 9141 (anciennes européennes) sont détectés automatiquement.
- **Tous les calculateurs, pas seulement le moteur.** En CAN, le boîtier lit aussi les défauts de la
  boîte, de l'ABS, etc. La base contient plus de 12 000 codes, génériques et constructeur.
- **La voiture est reconnue toute seule** grâce au VIN : marque, modèle, année, moteur, type de boîte.
- **Une panne repérée avant le voyant.** Le mode 06 donne le résultat chiffré de chaque autotest
  (ratés par cylindre, catalyseur, sondes lambda…), avec ses limites.
- **Moins de pièces changées pour rien.** L'IA croise les codes, le freeze frame, les valeurs en
  direct et le mode 06, puis classe les causes probables avec les vérifications à faire.
- **Une réparation vérifiée tout de suite.** Après l'essai routier, « Rescanner » relit les
  autotests : on voit s'ils passent avec de la marge, sans attendre des jours.
- **Un historique et des rapports par voiture.** On garde une trace avant et après chaque
  intervention, et on peut montrer le rapport au client.
- **Les données vont directement dans Warsha**, sans ressaisie.
- **Conseil d'éco-conduite.** Le boîtier conseille quand monter ou descendre un rapport, pour une
  boîte manuelle (4 à 7 vitesses) ou automatique.
- **Rapport engagé, rapport optimal, couple et puissance.** L'application affiche le rapport
  engagé, le meilleur rapport à cette vitesse avec son régime, le couple et la puissance du moment,
  et la puissance et le couple maxi de chaque voiture.
- **Un coût faible.** Une carte ESP32 avec un SparkFun OBD-II UART ou un dongle ELM327. Le serveur
  (Render) et l'IA (Groq) tournent sur des offres gratuites.

---

## 1. Le boîtier ESP32 — `obd-firmware/`

Projet PlatformIO (Arduino, ESP32).

### Connexion à la voiture
- **Câble seul** : carte SparkFun OBD-II UART reliée à l'ESP32. Le TX du SparkFun va sur le GPIO16,
  son RX sur le GPIO17. Le mode Bluetooth (dongle ELM327) a été supprimé.
- Les protocoles sont essayés dans cet ordre : CAN 11 bits 500k, KWP2000 rapide, CAN 29 bits, CAN
  250k, KWP2000 lent, ISO 9141-2, puis la recherche automatique de l'ELM. Le dernier protocole qui
  a marché est essayé en premier, jusqu'au prochain redémarrage du boîtier.
- **Rien n'est enregistré dans l'ESP32** (ni historique, ni mémoire permanente) : il envoie tout au
  serveur. L'historique est dans l'application, et le serveur renvoie au boîtier ses réglages
  (véhicule, contacteurs de frein et d'embrayage) quand il se connecte ou redémarre.

### Ce que le boîtier lit, et quand

| Mode OBD | Contenu | Quand |
|---|---|---|
| 09 (+ `22 F190`, `1A 90`) | VIN | au branchement |
| 03 · 07 · 0A (+ `19 02 FF` en CAN) | défauts confirmés, en attente, permanents, autres calculateurs | au branchement, toutes les 60 s, bouton « Rescanner » |
| 01 PID 01 | voyant moteur et moniteurs de préparation | avec les défauts |
| 02 | freeze frame | quand les défauts changent |
| 06 | autotests des moniteurs (CAN seulement) | au branchement, au premier démarrage du moteur, « Rescanner » |
| 01 | valeurs en direct | chaque seconde moteur tournant, toutes les 2 s contact mis |
| 01 PID A6 | **kilométrage** (compteur), surtout sur les voitures de 2019 et après | au branchement, puis toutes les 10 s |
| 01 PID 62 · 63 | **couple** réel (% du couple de référence) et couple de référence (N·m), si la voiture les annonce | chaque seconde (62), toutes les 10 s (63) |
| 01 PID A4 | **rapport engagé**, si la voiture l'annonce (voitures récentes, surtout boîtes automatiques) | chaque seconde moteur tournant |
| UDS `19 02` · `22 F113` | **calculateurs du véhicule** (ECM, ABS, SRS, BCM, IPC…, adresses de la marque d'après le VIN) : répond ou non, défauts, référence, réponse brute | quand le serveur découvre un nouveau VIN (moteur arrêté), bouton « Lire les calculateurs » |
| 04 | **effacement** de tous les codes moteur | **seulement** sur demande (« Tout effacer ») |
| UDS `14` | **effacement** d'un ou plusieurs codes choisis, ou de tous les codes d'un calculateur | **seulement** sur demande (« Effacer la sélection », « Effacer ses codes ») |

Tous les modes sauf le 04 et l'UDS `14` se contentent de **lire** : on peut les utiliser moteur
tournant, sans risque pour la voiture.

### Effacer des codes dans la voiture
L'effacement est toujours fait **par le boîtier, dans la voiture** : la page ne retire un code
qu'après la réponse de la voiture, puis le boîtier relit les défauts.

- **Tout effacer** (page Codes Défauts) : mode 04, tous les codes moteur / émissions.
- **Effacer la sélection** : on coche un ou plusieurs codes (page Codes Défauts, ou carte
  « Calculateurs du véhicule » de la page Moniteurs). Le boîtier envoie l'UDS `14` au calculateur de
  chaque code. Beaucoup de calculateurs **n'effacent pas un code seul** (refus « NRC 31 ») : le
  résultat le dit, avec un bouton pour effacer tous les codes de ce calculateur.
- **Effacer ses codes** (carte d'un calculateur) : tous les codes de ce seul calculateur.
- Le résultat s'affiche code par code. Un code effacé qui **revient** à la relecture signale une
  panne toujours présente. Une voiture en ligne K n'accepte que « Tout effacer ».
- Contact mis, moteur à l'arrêt. Une demande que le boîtier ne reçoit pas en 2 minutes (débranché)
  est abandonnée : rien n'est effacé.

### VIN : lu dans la voiture, envoyé à l'application web
Le VIN fait tout seul ce trajet, sans rien taper :

1. **Le boîtier lit le VIN dans la voiture** au branchement. Il interroge tous les calculateurs qui
   répondent et garde la valeur majoritaire.
2. **Il le vérifie** : 17 caractères, et le chiffre de contrôle ISO 3779 quand il est obligatoire.
3. **Il le décode sur place** : constructeur (environ 140 préfixes WMI), pays d'assemblage, année
   probable. Ce décodage s'affiche déjà sur la page locale du boîtier, même sans Internet.
4. **Il envoie le VIN au serveur**, puis à l'**application web** : il s'affiche dans l'onglet
   « Sélection Véhicule », sous « VIN lu dans la voiture », avec le décodage du boîtier.
5. **Le serveur décode le VIN en entier** (préfixes WMI, NHTSA, tables PSA) : marque, modèle,
   année, moteur, type de boîte. La voiture devient le véhicule actif de l'application.
6. **Le serveur renvoie ces informations au boîtier**, qui s'en sert pour les conseils
   d'éco-conduite et sa page locale.

Dans l'onglet « Sélection Véhicule », on peut garder la **détection automatique** (VIN lu par le
boîtier) ou passer en **saisie** pour taper le VIN à la main. En détection automatique, une autre
voiture branchée est reconnue toute seule grâce à son VIN.

### Calculateurs du véhicule (modules)
Comme l'outil de diagnostic de l'atelier, le boîtier interroge un par un les calculateurs de la
voiture. Pour chacun, il lit :

- s'il **répond** ;
- ses **codes défaut** (UDS `19 02`), notés comme chez Ford : `B1317-1C` ;
- sa **référence** (`22 F113`, sinon `F111`) ;
- la **réponse brute** de l'adaptateur et le temps de lecture (« Détail de la lecture » sur le site).

**Les adresses dépendent de la marque**, connue par le VIN lu dans la voiture
(`obd-backend/module_tables.js`). Le serveur les envoie au boîtier avec chaque demande de lecture :
adresse de requête et adresse de réponse, car chaque marque a sa règle (Ford, Mazda, Toyota,
Hyundai / Kia : requête + 8 ; VW / Audi / Skoda / Seat : + 6A ; Renault / Dacia / Nissan : + 20 ;
PSA : − 20 ou − 100).

| Marque | Modules lus | Origine des adresses |
|---|---|---|
| Ford | 26 : ECM, TCCM, ABS, SRS, BCM, IPC, PSCM… | manuel atelier Ranger 2019 et FORScan (GPSM `701`, IPM-B `7B1` non confirmés) |
| Mazda | ECM, TCM, ABS, SRS, IPC, BCM, PSCM | adresses Ford, à confirmer |
| VW / Audi / Skoda / Seat | ECM, TCM, ABS, SRS, IPC, BCM, passerelle, direction, colonne, clim, info | UDS courantes (vers 2012 et après), à confirmer |
| Renault / Dacia / Nissan | ECM, TCM, ABS, SRS, UCH, IPC, direction, clim | CanZE, DDT4All, à confirmer |
| Hyundai / Kia | ECM, TCM, ABS, SRS, direction, BCM, IPC, clim, clé | outils libres, à confirmer |
| Toyota / Lexus | ECM, TCM, hybride, ABS, SRS, IPC, clim, direction | courantes, à confirmer |
| Peugeot / Citroën / DS | ECM, boîte, ABS, SRS, BSI | Diagbox, à confirmer |
| Opel / Chevrolet (GM) | ECM, boîte auto | les autres modules GM parlent GMLAN, souvent sur des réseaux que l'ELM327 ne lit pas |
| Haval / GWM | ECM, boîte, calculateurs OBD 7E2 à 7E7 (hybride) | adresses OBD standard ; GWM ne publie pas celles des autres modules |
| Autres marques | calculateurs OBD 7E0 à 7E7 | adresses standard |

Sur la page « Moniteurs OBD », **« Modifier les adresses »** corrige, ajoute ou retire des modules
pour la voiture branchée (clé : VIN, sinon marque et modèle). On peut partir de la table d'une autre
marque (Opel récente sur base PSA, par exemple). Sans adresses du serveur (ancien serveur), le boîtier
garde la table Ford (`kModules` dans `obd-firmware/src/dtc_scanner.cpp`).

Quand le serveur découvre un nouveau VIN, il demande tout de suite une lecture avec les adresses de la
marque, sauf moteur tournant : la lecture bloque le boîtier environ 0,7 s par adresse sans réponse,
sans envoi à Warsha. Lecture seule, CAN 11 bits uniquement. « Pas de réponse » : module absent, à une
autre adresse, ou sur un autre réseau de la voiture que la prise OBD ne relie pas à l'adaptateur. Le
résultat s'affiche dans l'onglet « Moniteurs OBD » et dans le rapport ; il n'est jamais envoyé à Warsha.

### Éco-conduite
Moteur tournant, le boîtier conseille de **monter** ou de **descendre** un rapport, ou
d'**accélérer plus doucement**. Le conseil dépend du régime, de la charge, du papillon, de la
vitesse, du carburant, du type de boîte et du nombre de rapports, réglés par voiture. Ce conseil est
affiché sur la page locale, dans l'application et sur le port série. Il n'est jamais envoyé à Warsha.

### Rapport engagé, rapport optimal, couple et puissance
Calculés par le serveur (`drive_profile.js`), affichés dans la carte « Rapport engagé &
performances » de la vue d'ensemble :

- **Rapport engagé.** Si la voiture donne le PID A4, il est **lu dans la voiture**. La norme fixe
  le rapport de boîte, (256C+D)/1000. Le numéro du rapport vient de relevés de terrain : il reste
  à vérifier sur une voiture qui l'annonce. Sinon le rapport est **calculé** : régime ÷ vitesse
  est fixe pour chaque rapport quand l'embrayage est relâché. Le serveur apprend ces valeurs
  pour chaque voiture en roulant (deux lectures stables de suite, au-dessus de 15 km/h et de
  1 000 tr/min). Le rapport est **exact** quand tous les rapports ont été vus et que le nombre de
  rapports est renseigné. Il est « probable » quand certains rapports n'ont pas encore été vus :
  ils sont alors placés d'après l'étagement habituel des boîtes. Avec trop peu de rapports
  vus, l'application affiche « apprentissage » plutôt qu'un numéro faux. Point mort ou
  embrayage enfoncé : « N ». Électrique : sans rapports.
- **Boîte CVT** (onglet Véhicule, « Variation continue ») : rien n'est appris en roulant, le rapport
  varie sans cesse. La page affiche le rapport de la boîte du moment (régime ÷ vitesse, avec le pont
  et le pneu). Une CVT qui simule des rapports (« CVT 9 vitesses ») : on choisit leur nombre, puis on
  saisit leurs rapports et le pont dans la carte « Pneu, roue et vitesse optimale ». Le rapport
  simulé tenu est alors reconnu (lecture stable au-dessus de 15 km/h, à moins de 5 %). Le boîtier
  reçoit « auto » (il ne connaît que auto et manuelle) : conseil éco sur l'accélérateur.
- **Levier de boîte automatique (D ou M).** Aucun PID OBD standard ne donne la position du levier :
  il faut une lecture propre à la marque, dans le calculateur de boîte. Seule connue :
  VW / Audi / Škoda / Seat / Cupra à boîte DSG (onglet Véhicule : boîte automatique), calculateur
  7E1 (réponse 7E9), lecture 22 38 15, premier octet 00 P, 01 R, 02 N, 03 D, 04 S, 05 M (relevé sur
  une Golf 7 2016 à boîte DQ250, github.com/mrfixpl/MQB-sniffer ; à vérifier sur les autres boîtes).
  Le serveur envoie la lecture au boîtier (`lsig` de SET_VEHICLE, « 7E1:223815 », vide = aucune) et
  la renvoie si le boîtier redémarre. Le boîtier la lit toutes les 2 s, contact mis ou moteur
  tournant (après l'envoi Warsha), toutes les 30 s si elle est refusée ou sans réponse ; il renvoie
  `lsig`, `lv_st` (1 lu, 2 refusé, 3 pas de réponse, 4 impossible) et `lv` (réponse brute) au
  serveur seulement, jamais à Warsha. La carte « Rapport engagé » affiche « Levier : D ·
  automatique », « M · manuel »… ; en M, le rapport optimal est conseillé comme en boîte manuelle.
- **Rapport optimal.** C'est le plus haut rapport qui garde le moteur dans sa plage économique :
  diesel 1 300-2 000 tr/min, essence 1 500-2 500 tr/min. Si le couple maxi est connu, le bas de la
  plage suit son régime. L'application affiche aussi le régime de chaque rapport à la vitesse
  actuelle. En boîte automatique, seul le rapport engagé est affiché.
- **Couple et puissance maintenant.** Couple = PID 62 × PID 63, puissance = couple × régime ÷ 9 549
  (kW). Ce sont les valeurs calculées par le moteur. Le serveur garde, pour chaque voiture, les
  **pics mesurés** (couple et puissance avec leur régime). Pour approcher le maxi, il faut une
  accélération franche, pied au plancher.
- **Puissance et couple maxi de chaque voiture.** Ils viennent de l'onglet Véhicule (fiche
  constructeur ; carte grise : P.2 = puissance en kW, P.4 = régime) ou du décodage VIN pour la
  puissance. Sinon, l'application affiche la plage du catalogue (« 155-180 ch selon version ») ou
  le couple de référence lu dans le calculateur (PID 63).

Onglet **Moteur & Boîte** (`/moteur`) :

- **Quel rapport mettre ?** En haut, le rapport à mettre à la vitesse actuelle (« À 70 km/h, mettez
  la 6e · 1 550 tr/min »), puis le rapport engagé et le conseil (▲ montez, ▼ rétrogradez,
  ✓ bon rapport). Le tableau donne, pour chaque rapport, sa plage de vitesse conseillée, le régime en
  entrant et au passage du suivant, et la vitesse au régime maxi. Ces valeurs sont calculées avec
  les rapports appris de la voiture : « exact » quand toute la boîte a été apprise. Avant
  l'apprentissage, le tableau affiche les valeurs générales du boîtier.
- **Diagramme des vitesses** : le régime selon la vitesse dans chaque rapport, avec la plage
  économique et, en vert, le moment où passer le rapport suivant. Le survol (ou les flèches du
  clavier) donne le régime de chaque rapport à une vitesse.
- **Courbe caractéristique du moteur** : le couple (N·m) et la puissance (kW) selon le régime, en
  deux graphiques. La courbe constructeur passe exactement par le couple maxi et la puissance maxi
  saisis ; entre ces points, sa forme est une approximation. La courbe mesurée sur la voiture
  (PID 62 × 63) garde le couple le plus haut par tranche de 250 tr/min. Le point « maintenant » est
  le couple et la puissance du moment. Un tableau des valeurs est disponible.
- **Pneu, roue et vitesse optimale** : on saisit la référence du pneu (« 205/55 R16 91V ») ici ou
  dans l'onglet Véhicule (le rayon de roulement s'affiche dès la saisie, avec une liste de tailles
  courantes). En option, on ajoute les rapports de boîte et de pont de la fiche technique. Boîte
  manuelle : un seul pont (6 rapports en général). Boîte automatique à double embrayage (7DCT) :
  deux ponts, le pont 1 pour les rapports 1 à 4 et le pont 2 pour les rapports 5 à 7 (le rapport du
  changement de pont se choisit). Pas de marche arrière : ni rapport saisi, ni détection. La page donne les dimensions de la
  roue : largeur, flanc, jante, diamètre, rayon libre, rayon de roulement (3,05 × diamètre ÷ 2π,
  norme ETRTO), tours de roue par km, coordonnées depuis le centre de la roue, charge et vitesse
  maxi du pneu. Elle trace ensuite la vitesse selon le régime dans chaque rapport :
  V = régime × circonférence × 60 ÷ (1 000 × démultiplication). En vert, la plage d'utilisation de
  chaque rapport : moteur entre le régime de couple maxi et celui de puissance maxi (sinon, la plage
  économique). Sans rapports saisis, la démultiplication est déduite des rapports appris en roulant.
  Avec des rapports saisis et la boîte apprise, la page compare la vitesse OBD à la vitesse calculée
  avec le pneu (écart en %). En direct, elle affiche la rotation de la roue, la démultiplication
  engagée, l'effort à la roue (rendement de 90 % supposé), la plage d'utilisation du rapport du
  moment et son passage optimal. La plage est calculée d'après régime ÷ vitesse, même avant que les
  rapports soient appris.
  Le pneu et les rapports sont gardés sur le serveur avec le véhicule. Ils ne sont jamais envoyés au
  boîtier ni à Warsha.
- **Passage optimal des rapports (formules du cours)** : pour chaque passage du rapport i au
  rapport i+1, avec t = 1 ÷ (rapport de boîte × pont) :
  V optimale = 2 × π × R roue × t(i+1) × N couple maxi × 60 ÷ 1 000 (km/h) et
  N optimale = V optimale × 1 000 ÷ (2 × π × R roue × t(i) × 60) (tr/min). Passé à cette vitesse,
  le moteur retombe au régime de couple maxi dans le rapport suivant. Le tableau détaille le calcul de
  chaque ligne, et la courbe trace ce passage en orange. N couple maxi vient de la fiche du véhicule
  (début de la plage) et se modifie sur la page. R roue est le rayon de roulement, ou le rayon libre
  comme dans le cours.
- **Puissance en temps réel : couple × régime** : chaque lecture du boîtier est un point (régime,
  couple). Sa puissance (P = C × N ÷ 9 549) se lit sur des courbes d'égale puissance. Les points des
  3 dernières minutes restent affichés, les plus anciens s'estompent. Le couple vient du moteur
  (PID 62 × 63). Si la voiture ne le donne pas, il est estimé : charge moteur (PID 04) × couple maxi
  constructeur à ce régime (marqué « Couple estimé »). Un tableau donne les derniers points.

### Envois
- **Warsha** : un envoi par seconde, seulement moteur tournant (voir le contrat plus bas).
- **Serveur Render** : l'état complet toutes les 2 s, contact mis ou moteur tournant, et toutes les
  10 s quand aucune voiture n'est branchée. Le serveur répond avec les commandes de l'application
  (effacer, rescanner, redémarrer, véhicule).
- Ces deux envois sont indépendants : un serveur Render lent ou endormi ne retarde pas Warsha.

### Page locale du boîtier
- Le boîtier crée son propre Wi-Fi **« ESP32-OBD2 »**. Sa page est à l'adresse `http://192.168.4.1`
  ou `http://esp32-obd.local`.
- Elle montre les jauges, les défauts et le véhicule du moment, avec une page `/setup` (choix du
  véhicule). L'historique n'est pas sur le boîtier : il est dans l'application web.
- Les actions sensibles (effacer, redémarrer, changer le véhicule) demandent l'identifiant atelier.

### Journal sur le port série (115 200 bauds)
Chaque cycle de lecture, chaque valeur lue, chaque échange OBD brut, les lignes `[VIN]`,
`[MODE 06]`, `[ÉCO]`, `[MOTEUR]` et `[PUSH]`. Ces journaux se règlent par les options `LOG_*` de
`config.h`.

---

## 2. Le serveur — `obd-backend/`

Node.js avec Express et WebSocket. Il est déployé sur Render (fichier `render.yaml`), et se met à
jour tout seul à chaque envoi sur la branche `main`.

- **Réception des données du boîtier.** Les envois sont protégés par le secret de l'appareil. Une
  valeur non lue reste `null` : jamais un 0 inventé.
- **Diffusion en temps réel** vers l'application par WebSocket.
- **Détection automatique du véhicule.** Quand le boîtier envoie un nouveau VIN, le serveur le décode
  (préfixes WMI, NHTSA, tables PSA) et renvoie marque, modèle, moteur et boîte au boîtier. Le VIN
  peut aussi être tapé dans l'application (mode « saisie »).
- **Base de codes défaut**, plus de 12 000 codes, génériques et constructeur.
- **Décodage du mode 06** (`mode06.js`) : nom du moniteur, nom du test, unité, valeur mise à
  l'échelle, dans ou hors des limites.
- **Diagnostic IA** (`ai_diagnosis.js`, voir plus bas).
- **Historique** des diagnostics, **rapports** par voiture et pour tout le parc, **score de santé**.
- **Commandes vers la voiture** (effacer, rescanner, redémarrer), protégées par le mot de passe
  atelier `ADMIN_TOKEN`.
- **Simulateur Warsha** (`warsha_simulator.js`) : il envoie à Warsha exactement ce qu'enverrait le
  boîtier, pour tester sans voiture.
- **Pont local** (`esp32_bridge.js`) : il relaie les données d'un ESP32 joignable seulement en local
  (192.168.4.1) vers le serveur. Il ne sert que sur un PC.

### Variables d'environnement (Render › Environment)

| Variable | Rôle |
|---|---|
| `ADMIN_TOKEN` | mot de passe atelier : commandes vers la voiture, analyse IA à la demande |
| `GROQ_API_KEY` | clé Groq pour le diagnostic IA ; sans elle, l'IA est désactivée |
| `GROQ_MODEL` | facultatif, `openai/gpt-oss-120b` par défaut |
| `AI_REASONING_EFFORT` | facultatif, `low`, `medium` (par défaut) ou `high` |
| `AI_MAX_PER_HOUR` / `AI_MAX_PER_DAY` | plafond d'analyses automatiques, 10 par heure et 30 par jour par défaut |
| `WARSHA_DEVICE_SECRET` | secret de l'appareil Warsha pour le simulateur |
| `DEVICE_SECRET`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` | liaison boîtier et Supabase |
| `STORE_SUPABASE_URL`, `STORE_SUPABASE_KEY` | projet Supabase où garder les données du site (URL et clé publique) ; sans elles, rien n'est gardé |
| `STORE_SECRET` | secret de cette copie, 8 caractères au moins ; à défaut `ADMIN_TOKEN` |

### Données du site gardées dans Supabase

Le disque de Render (offre gratuite) est effacé à chaque mise en ligne, redémarrage ou mise en
veille (après 15 minutes sans trafic) : `data/obd_store.json` repart alors de la version du dépôt.
Le serveur garde donc aussi toutes ses données dans une ligne de la table `obd_site_store`
(`supabase_store.sql`) : voiture active, historique des diagnostics, parcours, rapports appris,
lectures des calculateurs, adresses corrigées, réglages des pédales, analyses IA.

- Il lit la copie au démarrage, avant d'ouvrir le port, puis la réécrit au plus toutes les 20 s
  et à l'arrêt (signal `SIGTERM` que Render envoie avant la mise en veille).
- Si Supabase ne répond pas au démarrage, il réessaie chaque minute et n'écrit rien avant
  d'avoir lu la copie : une copie ne peut pas être remplacée par des données vides.
- La table n'est pas lisible avec la clé publique. Seules les fonctions `obd_store_load` et
  `obd_store_save` y accèdent, avec le secret : le premier appel enregistre son empreinte, puis
  un autre secret est refusé.
- Le secret du boîtier (`DEVICE_SECRET`) n'est pas copié.
- Aucune valeur par défaut : sans `STORE_SUPABASE_URL`, rien ne part, pour ne jamais écrire par
  erreur dans le projet Supabase de Warsha.
- La page **Contrôles** affiche l'état (carte « Données du site ») ; détail :
  `GET /api/storage/status`.

Mise en place : exécuter `supabase_store.sql` dans Supabase › SQL Editor, puis ajouter les trois
variables dans Render › Environment. Pour changer de secret :
`update public.obd_site_store set secret_hash = null where id = 'main';` puis redémarrer le
service avec le nouveau.

Modèle pour un PC : `obd-backend/.env.example`, à copier en `.env`. Le fichier `.env` n'est jamais
commité.

---

## 3. L'application web — `obd-frontend/`

React avec Vite. Le serveur la distribue (dossier `obd-backend/public/`) : une seule adresse pour le
serveur et l'application, utilisable sur téléphone comme sur PC.

| Onglet | Contenu |
|---|---|
| Vue d'ensemble | état de la voiture, **kilométrage**, **diagnostic IA**, **autotests mode 06**, éco-conduite, **rapport engagé / optimal, couple, puissance**, score de santé |
| Moteur & Boîte | **quel rapport mettre** (vitesses de chaque rapport), **diagramme des vitesses**, **courbe caractéristique du moteur** (couple et puissance selon le régime), **pneu, roue et vitesse optimale**, **puissance en temps réel** (couple × régime) |
| Jumeau numérique 3D (`/jumeau`) | **voiture 3D** à tourner à la souris ou au doigt, en trois affichages (**rayons X**, **carrosserie** peinte avec vitres fumées, **pièces** seules) et cinq vues (3/4, côté, dessus, avant, arrière) avec rotation automatique : **l'endroit de chaque code défaut** (pièce en rouge / orange avec son code relié par un trait : cylindre n°, sonde O2 amont / aval, catalyseur, roue ABS, airbag, batterie…), **état des 9 systèmes** (moteur, échappement, refroidissement, transmission, freinage, airbags, électrique, carrosserie, réseau CAN : OK ou nombre de codes, valeur lue ; un clic vise la pièce), **combiné** (compte-tours, rapport, vitesse, température, tension), **rapport engagé** (sélecteur N 1 2 3… ou P R N D S M, levier qui bouge, boîte qui s'illumine et bandeau « ↑ 2e → 3e » à chaque passage), **frise des rapports** dans le temps et **historique des changements de rapport** (régime et vitesse au passage) ; petite version sur la Vue d'ensemble |
| Capteurs Live / Graphiques PID | jauges et courbes des valeurs en direct |
| Codes Défauts | défauts de chaque calculateur, statut, description, « Rescanner » |
| Moniteurs OBD | moniteurs de préparation (ratés, catalyseur, sondes, EGR, EVAP…), **calculateurs du véhicule** (ABS, airbags, BCM… : répond, défauts, référence), bouton « Lire les calculateurs » |
| Historique / Rapports Voitures | diagnostics enregistrés (avec le kilométrage), recherche par nom du client, immatriculation ou VIN, rapport par voiture (avec le client) et pour le parc, **analyse de conduite** et **rapport expert PDF** (choix de la période : tous les parcours ou un seul) |
| Sélection Véhicule | VIN automatique ou saisi, **client (nom du titulaire de la carte grise, immatriculation)**, marque, modèle, **motorisation choisie dans la liste du modèle (moteurs proposés d'après le VIN : année, carburant, cylindrée ; « Autre » pour la saisir)**, carburant, boîte, nombre de rapports |
| Décodeur VIN / Catalogue 98 marques | décodage d'un VIN (**logo du constructeur** dès que la marque est identifiée), catalogue des marques et modèles (**une carte par marque avec son logo**, ses initiales si le logo manque) |
| Contrôles | état de la liaison du boîtier (câble), données du site, effacer, rescanner, redémarrer, simulateur Warsha |

**Test en cours.** Chaque voiture diagnostiquée est un « test » (bandeau en haut des pages Vue
d'ensemble, Codes Défauts, Moniteurs et Véhicule). Quand la voiture change (autre VIN lu par le
boîtier, VIN saisi, ou autre marque / modèle choisi avec la case « C'est une autre voiture »), le
diagnostic de la voiture précédente est enregistré dans l'historique (« Fin du test … ») et un
nouveau test commence : courbes remises à zéro, défauts enregistrés sous le nouveau numéro de test.
Le bandeau permet de couper ce comportement ou de faire « Enregistrer et nouveau test » à la main
(par exemple après une réparation). Une voiture dont le VIN ne se lit pas n'est pas reconnue toute
seule : la choisir dans l'onglet Véhicule.

**Jumeau numérique : où est la pièce.** `obd-frontend/src/lib/dtcLocation.js` place chaque code
(codes moteur du boîtier et codes des calculateurs lus) sur une pièce du dessin : familles de la norme
SAE J2012 pour les codes génériques (P0302 = cylindre 2, P0136 = sonde O2 aval banc 1, P0420 =
catalyseur banc 1, P0731 = 1re incorrecte, U0121 = communication perdue avec l'ABS…), mots de la
description pour les codes constructeur (« avant gauche », « B1S2 », « airbag passager »…), sinon le
calculateur qui a donné le code (« emplacement probable » sur la page). Le dessin est générique
(traction, moteur transversal, conduite à gauche ; nombre de cylindres du décodage VIN, deux bancs pour
un V6 / V8 ou un code banc 2, filtre à particules sur un diesel) : sur la vraie voiture la pièce peut
être placée autrement. Le rapport vient de la page Moteur & Boîte (PID A4 ou régime ÷ vitesse appris) ;
le serveur garde le rapport engagé (`gear`) et le levier lu (`lv`) dans les points de l'historique des
trames. Rien de tout cela ne part vers Warsha. three.js n'est chargé que sur les pages qui montrent le
jumeau (fichier `CarTwin3D-*.js` à part, environ 160 Ko compressé).

**Rapport expert PDF.** Bouton « Rapport expert PDF » de la page Rapports Voitures ; le serveur
fait le PDF (`obd-backend/report_pdf.js`, pdfkit, A4, `POST /api/reports/vehicle/pdf`). Le client,
l'immatriculation et les observations restent dans le navigateur et partent avec la demande.
Contenu : informations générales (véhicule, parcours, résultat), analyse de la conduite (zone verte,
ralenti, anticipation, boîte), santé moteur et CO2, alertes et évènements, légende des objectifs
(vert / orange / rouge, valeurs indicatives pour un véhicule léger), fiche technique de la voiture
branchée (roue dessinée à l'échelle avec la lecture du flanc et ses dimensions, démultiplication et
vitesses par rapport, V et N optimales de passage, courbe vitesse / régime, couple et puissance
constructeur et mesurés avec la courbe caractéristique : `obd-backend/tech_sheet.js`, mêmes calculs que la
page Moteur & Boîte, pneu décodé par `obd-backend/tire.js`), diagnostic atelier (indice de santé,
contrôles, données lues par le boîtier : liaison, VIN lu, dernière valeur et mini / moyenne / maxi de
chaque PID sur la période, image figée, moniteurs de disponibilité, mode 06 ; codes défaut détaillés,
dernière analyse IA gardée pour cette voiture, calculateurs, entretien, historique, visa), puis les annexes
« Graphique n / Tableau n » (graphique 3D + tableau croisé régime × charge et régime × vitesse, en temps
et en carburant ; rapport au démarrage et temps par rapport), reliées par des liens internes.
- **Données de conduite.** `obd-backend/trip_stats.js` intègre chaque trame du boîtier dans le parcours
  du test en cours (`store.tripStats`, 60 parcours gardés, remis à zéro par un déploiement Render comme
  le reste du store) : temps moteur tournant / roulant / ralenti, distance (vitesse intégrée), zone verte
  = plage économique de `drive_profile.js`, freinages et accélérations brusques (> 3,5 / 3,0 m/s² entre
  deux trames), appuis frein (si le contacteur est lu), rapports, alertes (surchauffe > 105 °C, tension
  < 12,4 V moteur tournant ou > 15 V, régime élevé, > 130 km/h, voyant), codes défaut vus (durée,
  distance). Les trames du simulateur vont dans un parcours à part, utilisé seulement s'il n'y a pas de
  vraie donnée, et le PDF le signale en rouge.
- **Carburant estimé** pour les moteurs essence seulement : débit d'air (MAF) ÷ 14,7 ÷ 745 g/l,
  corrigé par STFT + LTFT, injection coupée (0) en décélération pied levé. Diesel, électrique ou voiture
  sans MAF : « (1) non disponible ». Une valeur sans assez de données est marquée « (2) ».
- **Logos des constructeurs.** `obd-frontend/public/logos/logo_<marque>.png` (copiés dans
  `obd-backend/public/logos` à la construction). La marque décodée est mise en minuscules, sans accents,
  mots séparés par « _ » (« Mercedes-Benz » → `mercedes_benz`, « Citroën » → `citroen`) ; même règle dans
  `obd-frontend/src/lib/brandLogo.js` (site) et `obd-backend/brand_logos.js` (PDF). Le logo s'affiche
  sur le décodeur VIN (« Marque identifiée par le VIN »), la barre du haut, la page Rapports et le PDF.
  Pour une nouvelle marque, ajouter son PNG et son nom dans la liste de `brandLogo.js`. Les logos
  ajoutés pour le catalogue viennent du jeu libre « car-logos-dataset » (filippofilip95, GitHub).
  Sans logo pour l'instant (initiales affichées) : Changhe, Ducati, Kawasaki, Piaggio, Secma, Triumph,
  Yamaha.

**Couleurs du site.** Trois boutons en haut : **Système** (suit le réglage clair / sombre de
l'ordinateur ou du téléphone, par défaut), **Blanc** et **Sombre** (couleurs d'origine, bleu nuit et
cyan). Le choix est gardé dans le navigateur (`localStorage` `obd-theme`, `obd-frontend/src/lib/theme.js`) ;
le fond blanc est le bloc `[data-theme='light']` de `index.css`. La scène 3D du jumeau reste sombre.

**Motorisation d'après le VIN.** `obd-frontend/src/lib/engines.js` découpe les moteurs du catalogue
(« 1.4-1.6 HDi / 1.6 THP ») et note chacun avec ce que donne le VIN : année du modèle, carburant
(diesel / essence lu par le boîtier, sinon le carburant décodé) et cylindrée. Les meilleurs sont marqués
« ★ d'après le VIN » ; s'il n'y en a qu'un, « prendre … » le choisit. Le catalogue donne des familles de
moteurs, pas chaque puissance.

---

## 4. Le diagnostic IA (Groq)

- **Quand il se lance.** Le boîtier a fini son diagnostic complet (VIN, défauts, mode 06), et l'état
  de la voiture est nouveau. Le serveur attend 8 secondes que tout soit stable, puis lance l'analyse.
  On peut aussi la lancer avec le bouton « Analyser maintenant », qui demande le mot de passe atelier.
- **Ce que reçoit l'IA** : le véhicule, le VIN, les codes défaut avec leur calculateur, le freeze
  frame, les moniteurs, les valeurs en direct et les autotests du mode 06.
- **Ce qu'elle renvoie, en français** :
  - la gravité, et si la voiture peut rouler ;
  - un résumé ;
  - les causes classées par probabilité, chacune avec les vérifications à faire et les pièces
    concernées ;
  - les actions immédiates, les conseils de conduite et les données à vérifier en plus.
- **Économe.** Si l'état de la voiture n'a pas changé (mêmes défauts), le serveur reprend le
  résultat déjà calculé, sans nouvel appel. Les analyses automatiques sont plafonnées par heure et
  par jour.
- **Rapide.** Une analyse prend environ 5 secondes et environ 4 000 jetons. L'offre gratuite de
  Groq permet à peu près une analyse par minute.
- **Indicatif.** Le résultat est à confirmer par les vérifications avant de remplacer une pièce.

---

## 5. Les données envoyées à Warsha

Le boîtier écrit dans Supabase **uniquement** par la fonction `rpc/push_obd_data`, et ne touche à
aucune autre table. Il suit ces règles :

- un envoi par seconde, **seulement moteur tournant** ;
- une valeur non lue vaut `null`, jamais 0 ni une ancienne valeur ;
- `dtc` est toujours un tableau ;
- à l'arrêt du moteur, un dernier envoi avec régime 0 et vitesse 0, puis plus rien ;
- le `vin` est celui lu dans la voiture.

Warsha reçoit des **valeurs brutes**, et fait lui-même son analyse. L'IA, le mode 06, le décodage
VIN du boîtier, l'éco-conduite et le kilométrage ne lui sont pas envoyés.

---

## 6. Utilisation à l'atelier, pas à pas

1. Brancher le boîtier sur la prise OBD et **mettre le contact**. Le moteur n'a pas besoin de
   tourner.
2. Ouvrir l'application. Le VIN, le véhicule, les défauts et le mode 06 arrivent, puis le diagnostic
   IA quelques secondes plus tard.
3. Démarrer le moteur si besoin. Les valeurs en direct s'affichent chaque seconde, et le mode 06 est
   relu une fois au premier démarrage.
4. Faire les vérifications proposées, puis réparer.
5. **Effacer les codes à la fin**, moteur arrêté et contact mis.
6. Faire un essai routier de 15 à 20 minutes, puis appuyer sur **« Rescanner »** pour vérifier les
   autotests.

> ⚠ Ne pas débrancher la batterie et ne pas effacer les codes **avant** d'avoir lu le diagnostic :
> la voiture remettrait à zéro le freeze frame, les moniteurs et les résultats du mode 06.

### Test réel : débrancher un capteur

Le code défaut n'apparaît pas toujours tout de suite. Trois choses se suivent : la voiture
enregistre le défaut, le boîtier le relit, puis l'application l'affiche.

| Étape | Délai |
|---|---|
| **La valeur du capteur change** dans « Capteurs Live ». Par exemple, la température d'eau saute à −40 °C ou le débit d'air tombe à 0. | 1 s pour le débit d'air, le régime, le papillon et la charge ; jusqu'à 10 s pour la température d'eau, la pression d'admission, la sonde lambda et la batterie |
| **Le calculateur enregistre le défaut.** Un capteur débranché donne un code de circuit, par exemple P0117/P0118 pour la température d'eau ou P0100 à P0103 pour le débitmètre. | quelques secondes à environ 1 minute, souvent moteur tournant |
| **Le boîtier relit les défauts.** | automatiquement toutes les **60 s**, ou **tout de suite** avec le bouton **« Rescanner »** |
| **L'application affiche le code** | 1 à 2 s après la relecture |
| **L'IA fait son analyse**, toute seule, puisque les défauts ont changé | environ 15 s après |

**Le code passe par des étapes**
- Il apparaît d'abord comme code **« en attente »** (mode 07). Le boîtier le lit déjà, donc il
  s'affiche dans l'application.
- Il devient **« confirmé »** et le **voyant moteur s'allume** soit tout de suite, soit seulement au
  cycle de conduite suivant. Cela dépend de la voiture et du capteur.

**Pour un test rapide : débranchez, attendez 30 secondes moteur tournant, puis appuyez sur
« Rescanner ».**

**Bons capteurs pour tester**
- sonde de température d'eau ;
- débitmètre d'air ;
- capteur de pression d'admission ;
- sonde de température d'air.

**À éviter**
- **Capteur vilebrequin** : le moteur cale ou ne démarre pas.
- **Airbag** : c'est dangereux.
- **Bobines ou injecteurs** moteur tournant : les ratés abîment le catalyseur.

Débranchez et rebranchez plutôt **contact coupé**.

**Après le test**
1. Rebranchez le capteur.
2. Contact mis et moteur arrêté, appuyez sur **« Effacer DTC »**.
3. Sur les voitures CAN récentes, un code peut rester affiché comme **« permanent »** (mode 0A).
   C'est normal : l'outil ne peut pas l'effacer, et le calculateur l'efface lui-même après quelques
   trajets sans défaut.

---

## 7. Installation

### Boîtier
1. Copier `obd-firmware/include/secrets.example.h` en `obd-firmware/include/secrets.h`, puis le
   remplir :
   - le Wi-Fi Internet (box ou partage de connexion du téléphone) ;
   - la clé publique Supabase ;
   - le secret de l'appareil Warsha ;
   - le secret pour le serveur ;
   - le mot de passe du Wi-Fi « ESP32-OBD2 » (8 caractères au moins) ;
   - l'identifiant et le mot de passe atelier (8 caractères au moins).
2. Vérifier `BACKEND_URL` dans `obd-firmware/include/config.h`, et le port COM dans
   `obd-firmware/platformio.ini`.
3. Compiler et flasher depuis la racine du dépôt :
   ```
   pio run -d obd-firmware            # compiler
   pio run -d obd-firmware -t upload  # flasher l'ESP32 branché en USB
   pio device monitor -d obd-firmware # journal série
   ```

### Serveur et application
- **Render** : le blueprint `render.yaml` crée le service. Il faut ensuite ajouter `ADMIN_TOKEN` et
  `GROQ_API_KEY` dans Render › Environment.
- **Sur un PC** :
  ```
  cd obd-backend && npm install && npm start          # serveur sur http://localhost:3001
  cd obd-frontend && npm install && npm run dev        # application en développement
  cd obd-frontend && npm run build:backend             # reconstruire l'application dans obd-backend/public
  ```

---

## 8. Sécurité

- Les secrets ne sont **jamais** commités : `obd-firmware/include/secrets.h` et `obd-backend/.env`
  sont dans `.gitignore`. La clé Groq et le mot de passe atelier ne vont que dans Render ›
  Environment.
- Les commandes qui agissent sur la voiture (effacer, redémarrer, véhicule) demandent le mot de passe
  atelier, dans l'application comme sur la page locale.
- Le nom du client et l'immatriculation sont des données personnelles : ils sont gardés **seulement
  dans le navigateur de l'appareil de l'atelier** (téléphone ou PC), reliés au VIN, et ne sont
  jamais envoyés au serveur, à Warsha ni à l'IA. L'application sur Render est publique, et son
  fichier de données repart à zéro à chaque redémarrage du service gratuit. Chaque appareil a donc
  sa propre liste de clients.
- Ne jamais faire tourner le simulateur Warsha en même temps que le boîtier s'ils utilisent le même
  secret d'appareil.

---

## 9. Organisation du dépôt

```
obd-firmware/     boîtier ESP32 (PlatformIO) : lecture OBD, VIN, mode 06, éco, envois, page locale
obd-backend/      serveur Node : API, WebSocket, véhicule, codes défaut, mode 06, IA, rapports
  public/         application web compilée (distribuée par le serveur)
obd-frontend/     sources de l'application web (React)
haval-backend/    API du catalogue des modèles Haval (service Render séparé)
dtc_db.js         base des codes défaut (lue par le serveur et le boîtier)
vehicles_db.js    catalogue des marques et des préfixes VIN
source-data/      listes de codes constructeur qui ont servi à construire la base
supabase_setup.sql  tables et fonction push_obd_data côté Supabase
supabase_store.sql  copie permanente des données du site (table obd_site_store)
render.yaml       déploiement Render
```

---

## 10. État du projet et limites (décembre 2026)

- Le serveur et l'application sont déployés sur Render. Le diagnostic IA Groq a été testé avec des
  données fictives.
- Le nouveau firmware (envoi à Render, décodeur VIN, mode 06, éco-conduite) compile, mais il **reste
  à flasher et à tester sur une voiture**.
- Mémoire flash de l'ESP32 : `firmware.bin` doit tenir dans la partition de l'application
  (1 966 080 octets). Le « Flash : 99,9 % » de PlatformIO ne compte que le code, pas les en-têtes
  de l'image. Le 7 décembre 2026, une image trop grosse de 4,9 Ko a été flashée, et le boîtier
  redémarrait en boucle (`rst:0x3 (SW_RESET)` juste après `entry 0x400805e4`).
  - Les tables de descriptions des codes défaut ont été retirées du boîtier
    (`DTC_DESCRIPTIONS 0` dans `config.h`). Il reste environ 67 Ko libres.
  - Leurs textes en français sont passés au serveur (`box_dtc_fr.json`, créé par
    `tools/import_box_dtc.js`).
  - `check_size.py` arrête maintenant la compilation, et donc le téléversement, si l'image ne
    tient pas.
- Le rapport engagé, le couple et la puissance n'ont pas encore été essayés sur une voiture. Le
  numéro de rapport du PID A4 reste à vérifier : le brut est gardé dans la trame (`a4_raw`).
- La lecture des calculateurs utilise les adresses de la marque (à confirmer, sauf Ford) ; elle n'a
  pas encore été essayée sur une voiture, pas plus que l'effacement ciblé (UDS 14).
- Le mode 06 ne marche qu'en CAN, en général sur les voitures de 2008 et après. Certains tests
  constructeur s'affichent en valeur brute.
- Sur l'offre gratuite, Render met le service en veille après 15 minutes sans trafic : le premier
  chargement est alors lent. Son disque est effacé à chaque redémarrage : sans les variables
  `STORE_SUPABASE_*`, la voiture active, l'historique et tout ce qui a été appris sont perdus.
  L'offre gratuite de Groq limite à environ une analyse IA par minute.
