import sqlite3
import json
import os

print("Exporting DTC database from dtc_codes.db...")
conn = sqlite3.connect(r'd:\OBD\dtc_codes.db')
c = conn.cursor()

c.execute("SELECT code, manufacturer, description FROM dtc_definitions")
rows = c.fetchall()

# Map: code -> { m: { MFR: desc }, g: generic_desc } or simple string
db = {}
for code, mfr, desc in rows:
    code = code.upper().strip()
    mfr = mfr.upper().strip()
    desc = desc.strip()
    if not code or not desc:
        continue
    
    if code not in db:
        db[code] = {}
    
    if mfr == 'GENERIC':
        db[code]['G'] = desc
    else:
        if 'M' not in db[code]:
            db[code]['M'] = {}
        db[code]['M'][mfr] = desc

# Add Renault / Dacia specific codes into the database as well
renault_symbol_codes = {
    "P0335": {"M": {"RENAULT": "Capteur PMH vilebrequin — Signal absent ou incohérent (DF017/DF007 Symbol)"}},
    "P0505": {"M": {"RENAULT": "Régulateur de ralenti pas-à-pas — Dérive de régime ralenti (DF018 Symbol 1.4 K7J)"}},
    "P0087": {"M": {"RENAULT": "Pression de rail carburant insuffisante — Circuit Delphi Common Rail (DF053 Symbol 1.5 dCi)"}},
    "P0089": {"M": {"RENAULT": "Régulateur de pression rail IMV — Risque limaille pompe Delphi DFP1 (DF137 Symbol dCi)"}},
    "P0105": {"M": {"RENAULT": "Capteur pression absolue admission MAP — Circuit / Prise d'air (DF004 Symbol D4F/K7J)"}},
    "P0120": {"M": {"RENAULT": "Potentiomètre papillon motorisé / pédale piste 1 — Signal hors plage (DF008 Symbol)"}},
    "P0220": {"M": {"RENAULT": "Potentiomètre pédale accélérateur piste 2 — Incohérence piste 1/2 (DF008 Symbol)"}},
    "P0300": {"M": {"RENAULT": "Ratés d'allumage multiples cylindres — Bobines crayons K4M / Bloc jumo D4F/K7J (DF059-DF062)"}},
    "P0400": {"M": {"RENAULT": "Vanne EGR recyclage gaz — Encrassage calamine ou bloquée ouverte (DF027 Symbol 1.5 dCi)"}},
    "P0420": {"M": {"RENAULT": "Rendement catalyseur sous le seuil — Sonde lambda aval ou catalyseur (DF110 Symbol Essence)"}},
    "P0670": {"M": {"RENAULT": "Boîtier commande relais préchauffage bougies — Circuit défaillant (DF025 Symbol 1.5 dCi)"}},
    "P1602": {"M": {"RENAULT": "Antidémarrage transpondeur UCH — Clé non reconnue / Bague Neiman (DF067 Symbol)"}},
    "DF017": {"G": "Capteur PMH vilebrequin — Signal absent (Renault Symbol / Clio)", "M": {"RENAULT": "Capteur PMH volant moteur — Signal absent ou incohérent"}},
    "DF018": {"G": "Circuit régulateur de ralenti pas-à-pas (Renault Symbol 1.4 K7J)", "M": {"RENAULT": "Régulateur de ralenti pas-à-pas — Butée ou encrassement"}},
    "DF053": {"G": "Fonction régulation pression de rail (Renault Symbol 1.5 dCi)", "M": {"RENAULT": "Pression rail minimale non atteinte — Risque pompe Delphi DFP1"}},
    "DF004": {"G": "Circuit capteur pression collecteur admission MAP (Renault)", "M": {"RENAULT": "Capteur pression admission MAP — Circuit ouvert ou court-circuit"}},
    "DF008": {"G": "Circuit potentiomètre de pédale piste 1 (Renault Symbol)", "M": {"RENAULT": "Connecteur pédalier accélérateur — Faux contact piste 1"}},
    "DF025": {"G": "Liaison diagnostic boîtier de préchauffage (Renault Symbol dCi)", "M": {"RENAULT": "Bougies de préchauffage coupées ou relais Nagares défectueux"}},
    "DF067": {"G": "Circuit liaison bague transpondeur antidémarrage (Renault Symbol)", "M": {"RENAULT": "Antidémarrage UCH — Clé non reconnue ou transpondeur dessoudé"}}
}

for code, val in renault_symbol_codes.items():
    if code not in db:
        db[code] = val
    else:
        if 'M' in val:
            if 'M' not in db[code]:
                db[code]['M'] = {}
            db[code]['M'].update(val['M'])
        if 'G' in val and 'G' not in db[code]:
            db[code]['G'] = val['G']

# Compress representation for compact size:
# If only G: "string"
# If has M: {"g": "string", "m": { "AUDI": "...", ... }}
compact_db = {}
for code, data in db.items():
    g = data.get('G')
    m = data.get('M')
    if not m and g:
        compact_db[code] = g
    elif m and not g:
        compact_db[code] = {"m": m}
    else:
        compact_db[code] = {"g": g, "m": m}

output_path = r'd:\OBD\dtc_db.js'
with open(output_path, 'w', encoding='utf-8') as f:
    f.write("// DTC Database generated from dtc_codes.db and source-data (18,805+ definitions)\n")
    f.write("window.DTC_GLOBAL_DATABASE = ")
    json.dump(compact_db, f, ensure_ascii=False, separators=(',', ':'))
    f.write(";\n")

# Copy to data folder too
data_output_path = r'd:\OBD\data\dtc_db.js'
os.makedirs(r'd:\OBD\data', exist_ok=True)
with open(data_output_path, 'w', encoding='utf-8') as f:
    f.write("// DTC Database generated from dtc_codes.db and source-data (18,805+ definitions)\n")
    f.write("window.DTC_GLOBAL_DATABASE = ")
    json.dump(compact_db, f, ensure_ascii=False, separators=(',', ':'))
    f.write(";\n")

size_kb = os.path.getsize(output_path) / 1024
print(f"Successfully generated {output_path} ({size_kb:.1f} KB, {len(compact_db)} distinct codes).")
