#include "web_server.h"
#include "dtc_lookup.h"
#include "vehicle_dtc.h"
#include "elm327.h"
#include "config.h"
#include "eco_drive.h"
#include "vin_decode.h"
#include <ArduinoJson.h>

// ═══════════════════════════════════════════════════════════════
//  web_server.cpp — Serveur HTTP complet
//  - Dashboard temps réel
//  - Page sélection véhicule (400+ modèles)
//  - Page historique diagnostics + suppression
//  - Codes P1 spécifiques par constructeur
// ═══════════════════════════════════════════════════════════════

// ─── CSS commun (injecté dans chaque page) ────────────────────
static const char COMMON_CSS[] PROGMEM = R"CSS(
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:system-ui,sans-serif;background:#f5f5f0;color:#1a1a1a;padding:16px}
.nav{display:flex;gap:8px;margin-bottom:18px;flex-wrap:wrap}
.nav a{padding:7px 14px;border-radius:8px;font-size:12px;text-decoration:none;color:#555;border:1px solid #d8d8d0;background:#fff}
.nav a:hover,.nav a.active{background:#1a1a1a;color:#fff;border-color:#1a1a1a}
.card{background:#fff;border:1px solid #e0e0d8;border-radius:12px;padding:16px;margin-bottom:12px}
.ct{font-size:10px;color:#999;text-transform:uppercase;letter-spacing:.06em;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between}
h2{font-size:16px;font-weight:600;margin-bottom:4px}
.sub{font-size:12px;color:#888;margin-bottom:18px}
label{display:block;font-size:12px;color:#666;text-transform:uppercase;letter-spacing:.06em;margin-bottom:5px;margin-top:14px}
select,input{width:100%;padding:9px 12px;border:1px solid #ddd;border-radius:8px;font-size:14px;background:#fff;color:#1a1a1a}
select:focus,input:focus{outline:none;border-color:#3B8BD4}
.btn{padding:9px 18px;border-radius:8px;font-size:13px;font-weight:500;cursor:pointer;border:1px solid transparent}
.btn-primary{background:#1a1a1a;color:#fff;border-color:#1a1a1a}
.btn-primary:hover{background:#333}
.btn-secondary{background:#fff;color:#1a1a1a;border-color:#d0d0c8}
.btn-secondary:hover{background:#f5f5f0}
.btn-danger{background:#fff;color:#e24b4a;border-color:#f0dada}
.btn-danger:hover{background:#fdf5f5}
.btn-warning{background:#fff;color:#ef9f27;border-color:#f0e0b0}
.btn-warning:hover{background:#fffbf0}
.d{width:9px;height:9px;border-radius:50%;flex-shrink:0;display:inline-block}
.d.ok{background:#1d9e75}.d.w{background:#ef9f27}.d.e{background:#e24b4a}.d.grey{background:#ccc}
.row{display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid #f0f0e8;font-size:13px}
.row:last-child{border-bottom:none}
.rn{flex:1}.rv{color:#555;text-align:right;font-variant-numeric:tabular-nums}
.badge-sev{font-size:10px;padding:2px 7px;border-radius:12px;font-weight:600}
.badge-sev.critical{background:#fdf5f5;color:#e24b4a}
.badge-sev.warning{background:#fffbf0;color:#ef9f27}
.badge-sev.info{background:#f0f5ff;color:#3B8BD4}
.arrow{position:relative}.arrow select{padding-right:28px}
.arrow::after{content:"▾";position:absolute;right:12px;top:50%;transform:translateY(-50%);color:#888;pointer-events:none}
#msg{margin-top:12px;padding:10px 14px;border-radius:8px;font-size:13px;display:none}
#msg.ok{background:#f0faf5;color:#1d9e75;border:1px solid #b6e8d3}
#msg.err{background:#fdf5f5;color:#e24b4a;border:1px solid #f0dada}
@media(max-width:600px){.g2,.g3{grid-template-columns:1fr!important}}
)CSS";

// ─── Page Setup — Sélection véhicule ─────────────────────────
static const char SETUP_HTML[] PROGMEM = R"HTML(<!DOCTYPE html><html lang="fr"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OBD-II — Véhicule</title>
<style>)HTML";
// (CSS est injecté dynamiquement dans _handleSetupPage)

static const char SETUP_HTML2[] PROGMEM = R"HTML(
.wrap{max-width:540px;margin:0 auto}
.g2f{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.tip{font-size:11px;color:#aaa;margin-top:16px;border-top:1px solid #f0f0e8;padding-top:14px;line-height:1.5}
</style></head><body>
<div class="wrap">
<div class="nav">
<a href="/">🏠 Dashboard</a>
<a href="/setup" class="active">🚗 Véhicule</a>
<a href="/history">📋 Historique</a>
</div>
<h2>Connexion à la voiture</h2>
<div class="card">
<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
<button class="btn btn-secondary" id="m-uart" onclick="setMode('uart')">🔌 Câble<br><small>SparkFun</small></button>
<button class="btn btn-secondary" id="m-bt" onclick="setMode('bt')">📶 Bluetooth<br><small>ELM327</small></button>
<button class="btn btn-secondary" id="m-auto" onclick="setMode('auto')">🔄 Auto<br><small>BT puis câble</small></button>
</div>
<div class="tip" id="mode-msg">Chargement…</div>
</div>
<script>
const MODE_NAMES={uart:'Câble (SparkFun)',bt:'Bluetooth (ELM327)',auto:'Auto'};
async function loadMode(){
try{
const d=await (await fetch('/data')).json();
['uart','bt','auto'].forEach(m=>document.getElementById('m-'+m).className='btn '+(d.obd_mode===m?'btn-primary':'btn-secondary'));
document.getElementById('mode-msg').textContent='Mode choisi : '+(MODE_NAMES[d.obd_mode]||'?')+' · liaison actuelle : '+d.conn_mode+(d.obd_ready?' · voiture connectée':' · voiture non connectée');
}catch(e){}
}
async function setMode(m){
document.getElementById('mode-msg').textContent='Changement vers '+MODE_NAMES[m]+'… reconnexion (10 à 40 s)';
try{ await fetch('/set_mode?mode='+m); }catch(e){}
setTimeout(loadMode,3000); setTimeout(loadMode,15000); setTimeout(loadMode,40000);
}
loadMode();
</script>

<h2>Contacteur de frein</h2>
<div class="card">
<label>Lecture constructeur : calculateur:requête[:octet:masque[:valeur]]</label>
<input id="bsig" type="text" autocomplete="off" placeholder="ex. 7E0:22XXXX, puis 7E0:22XXXX:0:01" oninput="bkEdit=1">
<button class="btn btn-primary" style="width:100%;margin-top:10px" onclick="setBrake()">Enregistrer</button>
<div class="tip" id="bk-msg">Chargement…</div>
<div class="tip">1. Entrez le calculateur et la requête seuls (ex. <strong>7E0:22XXXX</strong>), contact mis.<br>
2. Appuyez puis relâchez la pédale : notez l'octet qui change (0 = premier après le DID) et le bit (masque, ex. 01).<br>
3. Ajoutez-les : <strong>7E0:22XXXX:0:01</strong>. Valeur facultative si le bit s'éteint pédale appuyée : <strong>…:0:01:00</strong>.<br>
Vide = pas de lecture. Sans contacteur, les freinages sont comptés d'après la vitesse seule. Gardé pour cette voiture (VIN).</div>
</div>
<script>
const BK_ST={2:'refusé par le calculateur (DID inconnu, ou session de diagnostic nécessaire)',3:'pas de réponse (autre calculateur ?)',4:'impossible : K-Line, ou adaptateur sans filtre ATCRA'};
let bkEdit=0,bkHold=0;
async function loadBrake(){
if(Date.now()<bkHold)return;   // message de l'enregistrement encore affiché
try{
const d=await (await fetch('/data')).json();
const i=document.getElementById('bsig');
if(!bkEdit)i.value=d.bsig||'';
let t=!d.bsig?'Aucune lecture réglée':!d.bk_st?'Pas encore lu (voiture connectée, contact mis ?)':d.bk_st==1?'Réponse : '+((d.bk||'').match(/../g)||['vide']).map((h,k)=>'['+k+'] '+h).join('  '):'✗ '+BK_ST[d.bk_st];
if(d.bk_on!=null)t+=d.bk_on?' · 🟥 pédale appuyée':' · pédale relâchée';
document.getElementById('bk-msg').textContent=t;
}catch(e){}
}
async function setBrake(){
const i=document.getElementById('bsig'),m=document.getElementById('bk-msg');
try{const r=await fetch('/set_brake?sig='+encodeURIComponent(i.value.trim()));m.textContent=await r.text();bkHold=Date.now()+(r.ok?2500:8000);if(r.ok)bkEdit=0;}catch(e){m.textContent='Erreur réseau';}
}
loadBrake();setInterval(loadBrake,1500);
</script>

<h2>Sélection du véhicule</h2>
<p class="sub">Choisissez votre véhicule pour accéder aux codes P1 spécifiques au constructeur.</p>
<div class="card">
<label>Marque</label>
<div class="arrow"><select id="make" onchange="updateModels()">
<option value="">— Choisir une marque —</option>
<optgroup label="Européens">
<option>Abarth</option><option>Alfa Romeo</option><option>Audi</option>
<option>BMW</option><option>Citroën</option><option>Dacia</option>
<option>Fiat</option><option>Ford</option><option>Lancia</option>
<option>Mercedes-Benz</option><option>Mini</option><option>Opel / Vauxhall</option>
<option>Peugeot</option><option>Porsche</option><option>Renault</option>
<option>SEAT</option><option>Skoda</option><option>Smart</option>
<option>Volkswagen</option><option>Volvo</option>
</optgroup>
<optgroup label="Japonais">
<option>Daihatsu</option><option>Honda</option><option>Isuzu</option>
<option>Lexus</option><option>Mazda</option><option>Mitsubishi</option>
<option>Nissan</option><option>Subaru</option><option>Suzuki</option>
<option>Toyota</option>
</optgroup>
<optgroup label="Coréens">
<option>Hyundai</option><option>Kia</option><option>Ssangyong</option>
</optgroup>
<optgroup label="Américains">
<option>Cadillac</option><option>Chevrolet</option><option>Chrysler</option>
<option>Dodge</option><option>Ford US</option><option>Jeep</option>
<option>GMC</option><option>Pontiac</option><option>RAM</option>
</optgroup>
<optgroup label="Autres"><option>Autre</option></optgroup>
</select></div>

<label>Modèle</label>
<div class="arrow"><select id="model"><option>— Choisir d'abord une marque —</option></select></div>

<div class="g2f">
<div>
<label>Année</label>
<div class="arrow"><select id="year"></select></div>
</div>
<div>
<label>Carburant</label>
<div class="arrow"><select id="fuel">
<option value="gasoline">Essence</option>
<option value="diesel">Diesel</option>
<option value="hybrid">Hybride</option>
<option value="electric">Électrique</option>
<option value="lpg">GPL</option>
</select></div>
</div>
</div>

<label>Code moteur (optionnel)</label>
<input id="engine" type="text" placeholder="ex: Z14XEP, N47D20, 1KD-FTV...">

<div class="g2f" style="margin-top:14px">
<div>
<label>Cylindres</label>
<div class="arrow"><select id="cyl">
<option value="3">3 cyl</option><option value="4" selected>4 cyl</option>
<option value="5">5 cyl</option><option value="6">6 cyl</option>
<option value="8">8 cyl</option><option value="10">10 cyl</option>
<option value="12">12 cyl</option>
</select></div>
</div>
<div style="display:flex;align-items:flex-end">
<button class="btn btn-primary" style="width:100%" onclick="saveVehicle()">Enregistrer</button>
</div>
</div>
<div id="msg"></div>
<div class="tip">💡 Les codes <strong>P0, C0, B0, U0</strong> (SAE) s'appliquent à toutes les voitures OBD-II.<br>
Les codes <strong>P1</strong> sont spécifiques à votre constructeur et nécessitent ce choix.</div>
</div>

<div class="card" id="mfr-card" style="display:none">
<div class="ct"><span>Codes P1 disponibles pour ce constructeur</span><span id="mfr-count" style="font-size:11px;color:#aaa"></span></div>
<div id="mfr-list" style="max-height:300px;overflow-y:auto"></div>
</div>
</div>

<script>
const MODELS={
"Opel / Vauxhall":["Agila","Antara","Astra F","Astra G","Astra H","Astra J","Astra K","Cascada","Combo","Corsa B","Corsa C","Corsa D","Corsa E","Frontera","Insignia A","Insignia B","Meriva A","Meriva B","Mokka A","Mokka B","Movano","Omega","Signum","Vectra B","Vectra C","Vivaro","Zafira A","Zafira B","Zafira C"],
"Volkswagen":["Golf I","Golf II","Golf III","Golf IV","Golf V","Golf VI","Golf VII","Golf VIII","Polo 6N","Polo 9N","Polo 6R","Polo AW","Passat B5","Passat B6","Passat B7","Passat B8","Tiguan I","Tiguan II","T-Roc","T-Cross","Touareg I","Touareg II","Touareg III","Caddy","Transporter T5","Transporter T6","Crafter","Scirocco","Jetta","Sharan","Touran"],
"Audi":["A1 8X","A1 GB","A2","A3 8L","A3 8P","A3 8V","A3 8Y","A4 B5","A4 B6","A4 B7","A4 B8","A4 B9","A5 8T","A5 F5","A6 C5","A6 C6","A6 C7","A6 C8","A7","Q2","Q3 8U","Q3 F3","Q5 8R","Q5 FY","Q7 4L","Q7 4M","TT 8N","TT 8J","TT 8S"],
"SEAT":["Ibiza 6K","Ibiza 6L","Ibiza 6J","Ibiza KJ","Leon MK1","Leon MK2","Leon MK3","Leon MK4","Altea","Ateca","Arona","Tarraco","Toledo","Exeo","Mii"],
"Skoda":["Fabia MK1","Fabia MK2","Fabia MK3","Octavia MK1","Octavia MK2","Octavia MK3","Octavia MK4","Superb MK1","Superb MK2","Superb MK3","Yeti","Kodiaq","Karoq","Kamiq","Scala","Rapid"],
"BMW":["Série 1 E81","Série 1 E87","Série 1 F20","Série 1 F40","Série 2 F22","Série 3 E36","Série 3 E46","Série 3 E90","Série 3 F30","Série 3 G20","Série 4 F32","Série 4 G22","Série 5 E39","Série 5 E60","Série 5 F10","Série 5 G30","Série 7 E38","Série 7 E65","Série 7 F01","X1 E84","X1 F48","X1 U11","X3 E83","X3 F25","X3 G01","X5 E53","X5 E70","X5 F15"],
"Mini":["Cooper R50","Cooper R56","Cooper F55","Cooper F56","Clubman R55","Countryman R60","Countryman F60","Cabrio R57"],
"Mercedes-Benz":["Classe A W168","Classe A W169","Classe A W176","Classe A W177","Classe B W245","Classe B W246","Classe C W202","Classe C W203","Classe C W204","Classe C W205","Classe E W210","Classe E W211","Classe E W212","Classe E W213","Classe S W220","Classe S W221","GLA X156","GLC X253","GLE W166","Sprinter","Vito","Viano"],
"Peugeot":["106","107","108","205","206","207","208 I","208 II","306","307","308 I","308 II","406","407","408","508 I","508 II","1007","2008 I","2008 II","3008 I","3008 II","4008","5008","Bipper","Partner","Expert","Traveller","Boxer","RCZ"],
"Citroën":["AX","Saxo","C1","C2","C3 I","C3 II","C3 III","C4 Cactus","C4 I","C4 II","C5 I","C5 II","C6","C8","Xsara","Xsara Picasso","Berlingo I","Berlingo II","Berlingo III","Dispatch","Jumpy","Spacetourer","Jumper","DS3","DS4","DS5"],
"Renault":["Symbol II (2012)","Symbol 1.2 16V","Symbol 1.4 MPI","Symbol 1.5 dCi","Symbol 1.6 16V","Clio I","Clio II","Clio III","Clio IV","Clio V","Twingo I","Twingo II","Twingo III","Megane I","Megane II","Megane III","Megane IV","Laguna I","Laguna II","Laguna III","Scenic I","Scenic II","Scenic III","Scenic IV","Captur I","Captur II","Kadjar","Koleos","Talisman","Kangoo","Trafic","Master","Zoe","Fluence"],
"Dacia":["Duster MK1","Duster MK2","Sandero MK1","Sandero MK2","Sandero MK3","Logan MK1","Logan MK2","Logan MK3","Lodgy","Dokker","Jogger","Spring"],
"Ford":["Fiesta MK4","Fiesta MK5","Fiesta MK6","Fiesta MK7","Fiesta MK8","Focus MK1","Focus MK2","Focus MK3","Focus MK4","Mondeo MK1","Mondeo MK2","Mondeo MK3","Mondeo MK4","Mondeo MK5","Kuga MK1","Kuga MK2","Kuga MK3","EcoSport","Puma","Ranger","Transit","Transit Connect","Transit Custom","B-MAX","C-MAX","S-MAX","Galaxy","Fusion"],
"Fiat":["Punto MK1","Punto MK2","Punto MK3","500 312","500 319","Cinquecento","Panda MK1","Panda MK2","Panda MK3","Bravo II","Stilo","Tipo I","Tipo II","Doblo MK1","Doblo MK2","Ducato"],
"Alfa Romeo":["145","146","147","156","159","Giulia","Stelvio","Giulietta","GT","Brera","Mito","Tonale","4C"],
"Lancia":["Y","Ypsilon","Delta","Musa","Phedra"],
"Abarth":["500","595","695","Punto"],
"Toyota":["Yaris P1","Yaris P2","Yaris P3","Yaris P4","Corolla E110","Corolla E120","Corolla E140","Corolla E170","Corolla E210","Auris E150","Auris E180","Avensis T220","Avensis T250","Avensis T270","C-HR","RAV4 XA30","RAV4 XA40","RAV4 XA50","Camry XV50","Prius XW20","Prius XW30","Prius XW50","Land Cruiser","Hilux","HiAce"],
"Lexus":["IS 200","IS 250","IS 300","IS 350","GS 300","GS 450h","RX 300","RX 350","RX 400h","CT 200h","NX 200t","NX 300h","UX 250h"],
"Honda":["Civic EG","Civic EK","Civic EP","Civic FD","Civic FK","Jazz GD","Jazz GE","Jazz GK","Jazz GR","CR-V RD","CR-V RE","CR-V RM","CR-V RW","HR-V RU","Accord CG","Accord CM","Accord CU"],
"Nissan":["Micra K11","Micra K12","Micra K13","Micra K14","Note E11","Note E12","Juke F15","Juke F16","Qashqai J10","Qashqai J11","Qashqai J12","X-Trail T30","X-Trail T31","X-Trail T32","Navara D40","Navara D23","Pulsar C13","Leaf ZE0","Leaf ZE1"],
"Mazda":["Mazda 2 DY","Mazda 2 DE","Mazda 2 DJ","Mazda 3 BK","Mazda 3 BL","Mazda 3 BM","Mazda 3 BP","Mazda 6 GG","Mazda 6 GH","Mazda 6 GJ","CX-3","CX-5 KE","CX-5 KF","CX-30","MX-5 NA","MX-5 NB","MX-5 NC","MX-5 ND"],
"Mitsubishi":["Colt CJ","Colt CZ","Eclipse Cross","Galant","L200","Lancer","Outlander I","Outlander II","Outlander III","Pajero","ASX","Space Star"],
"Subaru":["Impreza GC","Impreza GD","Impreza GE","Impreza GP","Forester SG","Forester SH","Forester SJ","Forester SK","Legacy BD","Legacy BH","Outback","XV","BRZ","Levorg"],
"Suzuki":["Alto","Baleno","Celerio","Grand Vitara","Ignis","Jimny","Liana","S-Cross","Swift","SX4","Vitara","Wagon R","Across"],
"Daihatsu":["Sirion","Terios","Cuore","Materia","Copen"],
"Isuzu":["D-Max","Trooper","Rodeo"],
"Hyundai":["i10 PA","i10 IA","i20 PB","i20 GB","i30 FD","i30 GD","i30 PD","i40","Tucson JM","Tucson TL","Tucson NX4","Santa Fe SM","Santa Fe CM","Santa Fe DM","Elantra XD","Elantra HD","Elantra MD","Kona OS","Ioniq 5","Ioniq 6"],
"Kia":["Picanto TA","Picanto JA","Rio JB","Rio UB","Rio YB","Ceed ED","Ceed JD","Ceed CD","Sportage SL","Sportage QL","Sportage NQ5","Sorento BL","Sorento XM","Sorento UM","Stinger CK","Soul AM","Soul PS","Stonic YB","EV6"],
"Ssangyong":["Rexton","Korando","Musso","Tivoli","XLV"],
"Chevrolet":["Aveo T200","Aveo T250","Aveo T300","Captiva","Cruze J300","Equinox","Malibu","Spark","Trax"],
"Cadillac":["ATS","CTS","SRX","Escalade"],
"Chrysler":["300C","Voyager","Sebring","PT Cruiser"],
"Dodge":["Charger","Challenger","Durango","Journey","Nitro"],
"Ford US":["Mustang","F-150","Explorer","Expedition","Escape","Edge","Fusion"],
"Jeep":["Cherokee KJ","Cherokee KK","Cherokee KL","Grand Cherokee WJ","Grand Cherokee WK","Grand Cherokee WK2","Renegade","Compass","Wrangler JK","Wrangler JL","Gladiator"],
"GMC":["Sierra","Terrain","Acadia","Canyon","Yukon"],
"Pontiac":["G6","Grand Prix","Vibe","Solstice"],
"RAM":["1500","2500","3500","ProMaster"],
"Volvo":["V40","V50","V60 MK1","V60 MK2","V70","V90","S40","S60 MK1","S60 MK2","S80","S90","XC40","XC60 MK1","XC60 MK2","XC70","XC90 MK1","XC90 MK2","C30","C70"],
"Porsche":["911 996","911 997","911 991","Boxster 986","Boxster 987","Boxster 981","Cayman 987","Cayenne 9PA","Cayenne 92A","Cayenne 9YA","Macan","Panamera 970"],
"Smart":["Fortwo 450","Fortwo 451","Fortwo 453","Forfour W453"],
"Autre":["Autre modèle"],
};

const yearSel = document.getElementById('year');
for (let y = new Date().getFullYear(); y >= 1990; y--) {
const o = document.createElement('option');
o.value = y; o.textContent = y;
yearSel.appendChild(o);
}

function updateModels() {
const make = document.getElementById('make').value;
const sel  = document.getElementById('model');
sel.innerHTML = '';
const models = MODELS[make] || [];
if (!models.length) {
sel.innerHTML = '<option>Modèle non listé</option>';
} else {
models.forEach(m => { const o=document.createElement('option'); o.value=o.textContent=m; sel.appendChild(o); });
}
loadMfrCodes(make);
}

async function loadMfrCodes(make) {
if (!make) return;
try {
const r = await fetch('/mfr_codes?make='+encodeURIComponent(make));
const d = await r.json();
const card = document.getElementById('mfr-card');
const list = document.getElementById('mfr-list');
const cnt  = document.getElementById('mfr-count');
if (d.length === 0) { card.style.display='none'; return; }
card.style.display = 'block';
cnt.textContent = d.length + ' codes P1 disponibles';
list.innerHTML = d.map(c => `
<div class="row">
<span class="d ${c.severity==='critical'?'e':c.severity==='warning'?'w':'ok'}"></span>
<span class="rn"><strong style="font-family:monospace">${c.code}</strong> — ${c.desc}</span>
<span class="badge-sev ${c.severity}">${c.severity}</span>
</div>`).join('');
} catch(e) {}
}

async function saveVehicle() {
const make   = document.getElementById('make').value  || 'Inconnu';
const model  = document.getElementById('model').value || 'Inconnu';
const year   = document.getElementById('year').value;
const fuel   = document.getElementById('fuel').value;
const engine = document.getElementById('engine').value.trim() || '—';
const cyl    = document.getElementById('cyl').value;
const msg    = document.getElementById('msg');
try {
const r = await fetch('/set_vehicle', {
method:'POST',headers:{'Content-Type':'application/json'},
body: JSON.stringify({make,model,year,fuel,engine,cyl})
});
if (r.ok) {
msg.className='ok'; msg.style.display='block';
msg.textContent = `✓ ${make} ${model} (${year}) enregistré — redirection...`;
setTimeout(() => window.location = '/', 1500);
} else throw new Error('HTTP '+r.status);
} catch(e) {
msg.className='err'; msg.style.display='block';
msg.textContent = '✗ Erreur: '+e.message;
}
}
</script></body></html>)HTML";

// ─── Page Historique ──────────────────────────────────────────
static const char HISTORY_HTML[] PROGMEM = R"HTML(<!DOCTYPE html><html lang="fr"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OBD-II — Historique</title>
<style>)HTML";

static const char HISTORY_HTML2[] PROGMEM = R"HTML(
.wrap{max-width:800px;margin:0 auto}
.session{border:1px solid #e0e0d8;border-radius:10px;overflow:hidden;margin-bottom:12px;background:#fff}
.session-head{padding:12px 16px;display:flex;align-items:center;justify-content:space-between;cursor:pointer;user-select:none}
.session-head:hover{background:#f9f9f5}
.session-info{flex:1}
.session-title{font-size:14px;font-weight:600}
.session-sub{font-size:11px;color:#888;margin-top:2px}
.session-badges{display:flex;gap:6px;align-items:center}
.session-body{padding:14px 16px;border-top:1px solid #f0f0e8;display:none}
.session-body.open{display:block}
.session-dtc{margin-top:10px}
.dtci{background:#fdf5f5;border:1px solid #f0dada;border-radius:7px;padding:8px 11px;margin-bottom:6px}
.dtci.w{background:#fffbf0;border-color:#f0e0b0}
.dtci.i{background:#f5f9ff;border-color:#c8daf0}
.dtcc{font-family:monospace;font-weight:700;font-size:13px}
.dtcc.critical{color:#e24b4a}.dtcc.warning{color:#ef9f27}.dtcc.info{color:#3B8BD4}
.dtcd{font-size:11px;color:#777;margin-top:2px}
.dtcsys{font-size:10px;color:#aaa;text-transform:uppercase;margin-top:1px}
.meta-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:12px}
.meta-item .ml{font-size:10px;color:#aaa;text-transform:uppercase}
.meta-item .mv{font-size:14px;font-weight:500;margin-top:2px}
.empty{text-align:center;padding:40px;color:#aaa}
.empty-icon{font-size:40px;margin-bottom:10px}
.btn-sm{padding:5px 12px;font-size:11px;border-radius:6px;cursor:pointer;border:1px solid #d0d0c8;background:#fff;color:#1a1a1a}
.btn-sm:hover{background:#f5f5f0}
.btn-sm.danger{border-color:#f0dada;color:#e24b4a}
.btn-sm.danger:hover{background:#fdf5f5}
.cleared-badge{font-size:10px;padding:2px 8px;background:#f0faf5;color:#1d9e75;border:1px solid #b6e8d3;border-radius:12px}
.dtc-count{font-size:10px;padding:2px 8px;border-radius:12px;font-weight:600}
.dtc-count.has{background:#fdf5f5;color:#e24b4a;border:1px solid #f0dada}
.dtc-count.none{background:#f0faf5;color:#1d9e75;border:1px solid #b6e8d3}
.top-actions{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}
</style></head><body>
<div class="wrap">
<div class="nav">
<a href="/">🏠 Dashboard</a>
<a href="/setup">🚗 Véhicule</a>
<a href="/history" class="active">📋 Historique</a>
</div>

<div class="top-actions">
<div>
<h2>Historique des diagnostics</h2>
<p class="sub" style="margin-bottom:0">Sessions enregistrées depuis le démarrage</p>
</div>
<button class="btn btn-danger" onclick="confirmClearHistory()">🗑 Effacer tout l'historique</button>
</div>

<div id="hist-container"><div class="empty"><div class="empty-icon">📋</div>Aucune session enregistrée</div></div>

<script>
const IP = window.location.hostname;

const SEV_CLASS = {critical:'critical',warning:'warning',info:'info'};
const DTCI_BODY = {critical:'',warning:'w',info:'i'};

async function loadHistory() {
try {
const r = await fetch('/history_data');
const sessions = await r.json();
const c = document.getElementById('hist-container');
if (!sessions || sessions.length === 0) {
c.innerHTML = '<div class="empty"><div class="empty-icon">📋</div>Aucune session enregistrée</div>';
return;
}
c.innerHTML = sessions.map((s, idx) => {
const dtcHtml = s.dtc && s.dtc.length > 0
? s.dtc.map(d=>`<div class="dtci ${DTCI_BODY[d.severity]||''}">
<div class="dtcc ${SEV_CLASS[d.severity]||'info'}">${d.severity==='critical'?'🔴':d.severity==='warning'?'🟡':'🔵'} ${d.code}</div>
<div class="dtcd">${d.desc}</div>
<div class="dtcsys">${d.system}</div>
</div>`).join('')
: '<div style="font-size:12px;color:#1d9e75">✓ Aucun code défaut lors de cette session</div>';

return `<div class="session">
<div class="session-head" onclick="toggle(${idx})">
<div class="session-info">
<div class="session-title">🚗 ${s.make} ${s.model} — ${s.year}</div>
<div class="session-sub">${s.ts} &nbsp;·&nbsp; ${s.protocol} &nbsp;·&nbsp; ${s.engine}</div>
</div>
<div class="session-badges">
<span class="dtc-count ${s.dtc_count>0?'has':'none'}">${s.dtc_count>0?s.dtc_count+' DTC':'✓ Sain'}</span>
${s.cleared?'<span class="cleared-badge">✓ Effacé</span>':''}
<span style="color:#aaa;font-size:14px" id="arr-${idx}">▾</span>
</div>
</div>
<div class="session-body" id="body-${idx}">
<div class="meta-grid">
<div class="meta-item"><div class="ml">RPM</div><div class="mv">${s.rpm==null?'—':s.rpm}</div></div>
<div class="meta-item"><div class="ml">Vitesse</div><div class="mv">${s.speed==null?'—':s.speed+' km/h'}</div></div>
<div class="meta-item"><div class="ml">Temp.</div><div class="mv">${s.temp==null?'—':s.temp+'°C'}</div></div>
<div class="meta-item"><div class="ml">Batterie</div><div class="mv">${s.volt==null?'—':s.volt+'V'}</div></div>
</div>
<div class="session-dtc">${dtcHtml}</div>
</div>
</div>`;
}).join('');
} catch(e) {
document.getElementById('hist-container').innerHTML =
'<div class="empty">Erreur de chargement: '+e.message+'</div>';
}
}

function toggle(idx) {
const b = document.getElementById('body-'+idx);
const a = document.getElementById('arr-'+idx);
b.classList.toggle('open');
a.textContent = b.classList.contains('open') ? '▴' : '▾';
}

async function confirmClearHistory() {
if (!confirm('Effacer tout l\'historique des diagnostics ?\nCette action est irréversible.')) return;
try {
await fetch('/clear_history');
await loadHistory();
alert('✓ Historique effacé');
} catch(e) { alert('✗ Erreur: '+e.message); }
}

loadHistory();
</script>
</div></body></html>)HTML";

// ─── Dashboard ────────────────────────────────────────────────
static const char DASHBOARD_HTML[] PROGMEM = R"HTML(<!DOCTYPE html><html lang="fr"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OBD-II Dashboard</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:system-ui,sans-serif;background:#f5f5f0;color:#1a1a1a;padding:14px}
.nav{display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap}
.nav a{padding:7px 14px;border-radius:8px;font-size:12px;text-decoration:none;color:#555;border:1px solid #d8d8d0;background:#fff}
.nav a:hover,.nav a.active{background:#1a1a1a;color:#fff;border-color:#1a1a1a}
.topbar{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;flex-wrap:wrap;gap:8px}
.title h1{font-size:16px;font-weight:600}
.title .sub{font-size:11px;color:#888;display:flex;align-items:center;gap:5px;margin-top:2px}
.dot{width:7px;height:7px;border-radius:50%;background:#1d9e75;animation:p 1.5s ease-in-out infinite;display:inline-block}
@keyframes p{0%,100%{opacity:1}50%{opacity:.3}}
.actions{display:flex;gap:7px;flex-wrap:wrap}
.btn{padding:6px 12px;border-radius:7px;font-size:12px;cursor:pointer;border:1px solid #d0d0c8;background:#fff;color:#1a1a1a}
.btn:hover{background:#f0f0e8}
.btn-danger{border-color:#f0dada;color:#e24b4a}
.btn-danger:hover{background:#fdf5f5}
.obd-bar{font-size:11px;color:#aaa;background:#fff;border:1px solid #e8e8e0;border-radius:8px;padding:7px 12px;margin-bottom:12px;display:flex;gap:14px;flex-wrap:wrap}
.g3{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:10px}
.g3b{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:10px}
.g2{display:grid;grid-template-columns:2fr 1fr;gap:10px;margin-bottom:10px}
.card{background:#fff;border:1px solid #e0e0d8;border-radius:12px;padding:14px}
.ct{font-size:10px;color:#999;text-transform:uppercase;letter-spacing:.06em;margin-bottom:12px}
.gw{display:flex;flex-direction:column;align-items:center}
.gv{font-size:30px;font-weight:500;line-height:1;margin-top:-8px}
.gu{font-size:11px;color:#888;margin-top:5px}
.row{display:flex;align-items:center;gap:7px;padding:7px 0;border-bottom:1px solid #f0f0e8;font-size:13px}
.row:last-child{border-bottom:none}
.d{width:9px;height:9px;border-radius:50%;flex-shrink:0}
.d.ok{background:#1d9e75}.d.w{background:#ef9f27}.d.e{background:#e24b4a}.d.grey{background:#ccc}
.rn{flex:1}.rv{color:#555;text-align:right;font-variant-numeric:tabular-nums}
.status-banner{padding:14px 18px;border-radius:10px;margin-bottom:14px;display:flex;align-items:flex-start;gap:14px;box-shadow:0 1px 3px rgba(0,0,0,0.05)}
.status-banner.clean{background:#f0faf5;border:1px solid #b6e8d3;color:#137353}
.status-banner.error{background:#fdf5f5;border:2px solid #e24b4a;color:#a51d24}
.status-banner-icon{font-size:32px;line-height:1}
.status-banner-title{font-size:16px;font-weight:700;margin-bottom:3px}
.status-banner-sub{font-size:13px;opacity:0.95;line-height:1.4}
.dtc-full-card{background:#fff;border:1px solid #e0e0d8;border-left:5px solid #e24b4a;border-radius:10px;padding:14px;margin-bottom:12px;box-shadow:0 1px 3px rgba(0,0,0,0.05)}
.dtc-full-card.warning{border-left-color:#ef9f27}
.dtc-full-card.info{border-left-color:#3b8bd4}
.dtc-full-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}
.dtc-full-code{font-family:monospace;font-size:19px;font-weight:800;letter-spacing:0.04em}
.dtc-full-badge{font-size:11px;font-weight:700;padding:3px 9px;border-radius:6px;text-transform:uppercase}
.dtc-full-title{font-size:14px;font-weight:700;color:#111;margin-bottom:10px}
.dtc-block{margin-top:8px;font-size:12px;background:#fbfbf9;padding:9px 12px;border-radius:6px;border:1px solid #f0f0e8}
.dtc-block-label{font-weight:700;color:#333;margin-bottom:4px;display:flex;align-items:center;gap:5px}
.dtc-block-ul{margin-left:18px;color:#555;line-height:1.45}
.dtci{background:#fdf5f5;border:1px solid #f0dada;border-radius:7px;padding:9px 11px;margin-bottom:7px}
.dtci.w{background:#fffbf0;border-color:#f0e0b0}.dtci.i{background:#f5f9ff;border-color:#c8daf0}
.dtcc{font-family:monospace;font-weight:700;font-size:13px}
.dtcc.critical{color:#e24b4a}.dtcc.warning{color:#ef9f27}.dtcc.info{color:#3B8BD4}
.dtcd{font-size:11px;color:#777;margin-top:2px}
.dtcsys{font-size:10px;color:#aaa;text-transform:uppercase;margin-top:1px}
.ffg{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px}
.ffl{font-size:10px;color:#999;margin-bottom:3px}
.ffv{font-size:19px;font-weight:500}
.sr{display:flex;align-items:center;gap:7px;padding:6px 0;border-bottom:1px solid #f0f0e8;font-size:13px}
.sr:last-child{border-bottom:none}
.sn{flex:1}.ss{font-size:11px}
#st{font-size:11px;color:#aaa;text-align:right;margin-top:8px}
.badge{font-size:11px;padding:4px 11px;border-radius:20px;border:1px solid #d0d0c8;background:#fff}
.badge.ok::before{content:"● ";color:#1d9e75}.badge.e::before{content:"● ";color:#e24b4a}
.veh{font-size:11px;background:#fff;border:1px solid #e8e8e0;border-radius:8px;padding:7px 12px;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:8px}
.mfr-hint{font-size:10px;color:#888;margin-top:1px}
@media(max-width:600px){.g3,.g3b{grid-template-columns:1fr}.g2{grid-template-columns:1fr}}
</style></head><body>

<div class="nav">
<a href="/" class="active">🏠 Dashboard</a>
<a href="/setup">🚗 Véhicule</a>
<a href="/history">📋 Historique</a>
</div>

<div class="topbar">
<div class="title">
<h1 id="car-title">🔧 OBD-II Dashboard</h1>
<div class="sub"><span class="dot"></span> Données en direct — ESP32 + SparkFun OBD-II</div>
</div>
<div class="actions">
<button class="btn btn-danger" onclick="clearDTC()">🗑 Effacer DTC</button>
<span class="badge ok" id="badge">Connecté</span>
</div>
</div>

<div id="status-banner" class="status-banner clean">
<div class="status-banner-icon">✓</div>
<div>
<div class="status-banner-title" id="banner-title">DÉFAUT MOTEUR DÉTECTÉ : NON (Véhicule Sain)</div>
<div class="status-banner-sub" id="banner-sub">Calculateur moteur vierge de défauts. Voyant Check Engine (MIL) : ÉTEINT.</div>
</div>
</div>

<div class="veh">
<div>
<span id="veh-label">Chargement...</span>
<div class="mfr-hint" id="mfr-hint"></div>
</div>
</div>

<div class="obd-bar">
<span>🔌 <strong id="i-proto">—</strong></span>
<span>⚡ <strong id="i-baud">—</strong> bps</span>
<span>📡 <strong id="i-elm">—</strong></span>
<span>📊 OBD: <strong id="i-obd">—</strong></span>
</div>

<div class="g3">
<div class="card gw">
<div class="ct">Régime moteur</div>
<svg width="150" height="84" viewBox="0 0 150 84" style="overflow:visible">
<path d="M15 76 A60 60 0 0 1 135 76" fill="none" stroke="#eee" stroke-width="9" stroke-linecap="round"/>
<path id="a-rpm" d="M15 76 A60 60 0 0 1 135 76" fill="none" stroke="#3B8BD4" stroke-width="9" stroke-linecap="round" stroke-dasharray="188" stroke-dashoffset="188"/>
</svg>
<div class="gv" id="v-rpm">—</div><div class="gu">tr/min</div>
</div>
<div class="card gw">
<div class="ct">Vitesse</div>
<svg width="150" height="84" viewBox="0 0 150 84" style="overflow:visible">
<path d="M15 76 A60 60 0 0 1 135 76" fill="none" stroke="#eee" stroke-width="9" stroke-linecap="round"/>
<path id="a-spd" d="M15 76 A60 60 0 0 1 135 76" fill="none" stroke="#1D9E75" stroke-width="9" stroke-linecap="round" stroke-dasharray="188" stroke-dashoffset="188"/>
</svg>
<div class="gv" id="v-spd">—</div><div class="gu">km/h</div>
</div>
<div class="card gw">
<div class="ct">Temp. moteur</div>
<svg width="150" height="84" viewBox="0 0 150 84" style="overflow:visible">
<path d="M15 76 A60 60 0 0 1 135 76" fill="none" stroke="#eee" stroke-width="9" stroke-linecap="round"/>
<path id="a-tmp" d="M15 76 A60 60 0 0 1 135 76" fill="none" stroke="#EF9F27" stroke-width="9" stroke-linecap="round" stroke-dasharray="188" stroke-dashoffset="188"/>
</svg>
<div class="gv" id="v-tmp">—</div><div class="gu">°C</div>
</div>
</div>
<div class="card" id="eco" style="display:none;text-align:center;font-size:22px;font-weight:700"></div>
<div class="card" id="brk" style="display:none;text-align:center;font-size:15px"></div>

<div class="g3b">
<div class="card">
<div class="ct">Paramètres moteur</div>
<div class="row"><span class="d ok" id="d-load"></span><span class="rn">Charge moteur</span><span class="rv" id="v-load">—</span></div>
<div class="row"><span class="d grey"></span><span class="rn">MAP admission</span><span class="rv" id="v-map">—</span></div>
<div class="row"><span class="d grey"></span><span class="rn">Avance allumage</span><span class="rv" id="v-ign">—</span></div>
<div class="row"><span class="d grey"></span><span class="rn">MAF</span><span class="rv" id="v-maf">—</span></div>
<div class="row"><span class="d w" id="d-o2"></span><span class="rn">Lambda O₂</span><span class="rv" id="v-o2">—</span></div>
<div class="row"><span class="d grey"></span><span class="rn">Pression rail</span><span class="rv" id="v-frp">—</span></div>
</div>
<div class="card">
<div class="ct">Alimentation &amp; Carburant</div>
<div class="row"><span class="d ok" id="d-bat"></span><span class="rn">Batterie</span><span class="rv" id="v-bat">—</span></div>
<div class="row"><span class="d grey"></span><span class="rn">Niveau carburant</span><span class="rv" id="v-fl">—</span></div>
<div class="row"><span class="d ok" id="d-stft"></span><span class="rn">STFT B1</span><span class="rv" id="v-stft">—</span></div>
<div class="row"><span class="d ok" id="d-ltft"></span><span class="rn">LTFT B1</span><span class="rv" id="v-ltft">—</span></div>
<div class="row"><span class="d grey"></span><span class="rn">Papillon</span><span class="rv" id="v-tps">—</span></div>
<div class="row"><span class="d grey"></span><span class="rn">Temp. ambiante</span><span class="rv" id="v-amb">—</span></div>
</div>
<div class="card">
<div class="ct">Codes défaut DTC (<span id="dtc-count">0</span>)</div>
<div id="dtc-box"><div style="font-size:12px;color:#aaa;padding:6px 0">Lecture en cours...</div></div>
</div>
</div>

<div class="card" style="margin-bottom:10px">
<div class="ct" style="display:flex;justify-content:space-between;align-items:center">
<span>📋 Diagnostic Mécanique Détaillé (Causes, Symptômes &amp; Solutions)</span>
<span id="dtc-count-badge" class="badge ok">0 Défaut</span>
</div>
<div id="dtc-full-details-container">
<div style="font-size:13px;color:#1d9e75;padding:8px 0">✓ Le calculateur ne signale aucun dysfonctionnement. Tous les systèmes fonctionnent normalement.</div>
</div>
</div>

<div class="g2">
<div class="card">
<div class="ct">Freeze Frame — Données au moment du défaut</div>
<div class="ffg">
<div><div class="ffl">RPM au défaut</div><div class="ffv" id="ff-r">—</div></div>
<div><div class="ffl">Vitesse</div><div class="ffv" id="ff-s">—</div></div>
<div><div class="ffl">Temp.</div><div class="ffv" id="ff-t">—</div></div>
<div><div class="ffl">Charge</div><div class="ffv" id="ff-l">—</div></div>
</div>
</div>
<div class="card">
<div class="ct">Statut systèmes</div>
<div class="sr"><span class="d ok" id="s-mis"></span><span class="sn">Allumage/Rates</span><span class="ss" id="t-mis">OK</span></div>
<div class="sr"><span class="d ok" id="s-cat"></span><span class="sn">Catalyseur</span><span class="ss" id="t-cat">OK</span></div>
<div class="sr"><span class="d ok" id="s-o2"></span><span class="sn">Sonde O₂</span><span class="ss" id="t-o2">OK</span></div>
<div class="sr"><span class="d ok" id="s-egr"></span><span class="sn">EGR</span><span class="ss" id="t-egr">OK</span></div>
<div class="sr"><span class="d ok" id="s-evap"></span><span class="sn">EVAP</span><span class="ss" id="t-evap">OK</span></div>
<div class="sr"><span class="d ok" id="s-air"></span><span class="sn">Admission air</span><span class="ss" id="t-air">OK</span></div>
</div>
</div>
<div id="st">Connexion...</div>

<script>
const IP = window.location.hostname;
function arc(id,pct){const e=document.getElementById(id);if(e)e.style.strokeDashoffset=188*(1-Math.min(1,Math.max(0,pct)));}
function dot(id,state){const e=document.getElementById(id);if(e)e.className='d '+state;}
function set(id,val){const e=document.getElementById(id);if(e)e.textContent=val;}
function N(v,d,u){return v==null?'—':Number(v).toFixed(d)+(u||'');}
function SG(v,d,u){return v==null?'—':(v>=0?'+':'')+Number(v).toFixed(d)+(u||'');}
function sys(did,tid,ok){dot(did,ok?'ok':'e');const t=document.getElementById(tid);if(t){t.textContent=ok?'OK':'Défaut';t.style.color=ok?'#888':'#e24b4a';}}
const SEV={critical:'critical',warning:'warning',info:'info'};
const DBODY={critical:'',warning:'w',info:'i'};

function getDtcDiagnostic(code, desc) {
const c = (code || '').toUpperCase();
let meaning = desc || 'Anomalie enregistrée par le calculateur.';
let causes = [], symptoms = [], solutions = [], severity = 'warning';

if (c === 'P0171') {
meaning = 'Mélange air/carburant trop pauvre sur le banc 1 (Trop d\'air aspiré ou pas assez d\'essence injectée).';
causes = [
'Prise d\'air après le débitmètre (durite d\'admission percée, fissurée ou déboîtée)',
'Débitmètre massique d\'air (MAF) encrassé par des impuretés ou défectueux',
'Filtre à essence colmaté ou pompe à carburant avec pression insuffisante',
'Injecteur(s) d\'essence encrassé(s) ou grippé(s)',
'Sonde Lambda O2 amont fatiguée ou décalée'
];
symptoms = ['Perte de puissance à l\'accélération', 'Ralenti instable / moteur qui broute', 'Surconsommation de carburant'];
solutions = [
'Inspecter l\'étanchéité des durites en caoutchouc du circuit d\'admission',
'Nettoyer le capteur de débit d\'air (MAF) avec un spray nettoyant spécifique',
'Contrôler la pression d\'essence au niveau de la rampe commune',
'Tester la tension de la sonde Lambda amont'
];
severity = 'warning';
} else if (c === 'P0172') {
meaning = 'Mélange air/carburant trop riche sur le banc 1 (Trop d\'essence ou manque d\'air).';
causes = [
'Injecteur bloqué en position ouverte ou fuyard',
'Filtre à air très encrassé',
'Régulateur de pression de carburant défectueux',
'Sonde de température liquide ECT faussée (calculateur bloqué en mode enrichissement à froid)'
];
symptoms = ['Fumée noire à l\'échappement', 'Forte odeur d\'essence non brûlée', 'Baisse nette des performances'];
solutions = [
'Contrôler et remplacer le filtre à air',
'Tester l\'étanchéité des injecteurs',
'Vérifier la sonde de température moteur'
];
severity = 'warning';
} else if (c === 'P0128') {
meaning = 'Thermostat d\'eau défaillant : Température moteur inférieure au seuil de consigne.';
causes = [
'Thermostat d\'eau (Calorstat) bloqué en position ouverte',
'Sonde de température de liquide de refroidissement (ECT) défectueuse',
'Niveau de liquide de refroidissement trop bas'
];
symptoms = ['Moteur très long à chauffer (n\'atteint pas 85-90°C)', 'Chauffage de l\'habitacle faible ou tiède', 'Surconsommation à froid'];
solutions = [
'Remplacer le thermostat d\'eau et son joint d\'étanchéité',
'Purger le circuit de liquide de refroidissement',
'Vérifier la sonde de température liquide'
];
severity = 'warning';
} else if (c.startsWith('P030')) {
const cyl = c === 'P0300' ? 'multiples cylindres' : 'cylindre ' + c.slice(-1);
meaning = 'Ratés d\'allumage destructeurs détectés sur ' + cyl + ' (Risque de détruire le pot catalytique !).';
causes = [
'Bougie(s) d\'allumage usée(s), charbonnée(s) ou écartement d\'électrodes anormal',
'Bobine d\'allumage défaillante ou isolant craquelé',
'Faisceau haute tension d\'allumage abîmé',
'Injecteur bouché ou manque de compression sur le cylindre'
];
symptoms = ['Moteur qui tourne sur 3 cylindres avec fortes vibrations', 'Perte de puissance majeure', 'Voyant moteur qui clignote', 'Odeur d\'essence non brûlée'];
solutions = [
'Remplacer sans attendre les bougies d\'allumage',
'Intervertir la bobine incriminée avec un autre cylindre pour valider la panne',
'Vérifier l\'état du connecteur et du faisceau d\'allumage'
];
severity = 'critical';
} else if (c === 'P0400' || c === 'P0401' || c === 'P0402') {
meaning = 'Recirculation des gaz d\'échappement (Vanne EGR) : Débit insuffisant ou bloqué.';
causes = [
'Vanne EGR grippée ou bloquée par la suie et la calamine',
'Conduit métallique d\'EGR ou collecteur d\'admission calaminé',
'Capteur de position ou électrovanne de commande défaillante'
];
symptoms = ['Trous à l\'accélération et à-coups entre 1500 et 2500 tr/min', 'Fumée à l\'échappement', 'Mise en sécurité (mode dégradé)'];
solutions = [
'Démonter la vanne EGR et la décalaminer avec un spray nettoyant vanne EGR/four',
'Nettoyer le conduit d\'admission attenant',
'Remplacer la vanne si le moteur électrique interne est grillé'
];
severity = 'warning';
} else if (c === 'P0420' || c === 'P0430') {
meaning = 'Efficacité du pot catalytique sous le seuil d\'efficacité (Banque 1).';
causes = [
'Convertisseur catalytique usé, encrassé ou céramique interne fondue',
'Sonde Lambda aval (après catalyseur) défectueuse',
'Fuite d\'air sur la ligne d\'échappement en amont'
];
symptoms = ['Odeur désagréable d\'œuf pourri à l\'échappement', 'Échec assuré au contrôle technique antipollution'];
solutions = [
'Vérifier l\'absence de fuite ou de trou sur l\'échappement',
'Contrôler la tension de la sonde Lambda aval (doit être stable vers 0.5-0.7V)',
'Remplacer le pot catalytique si nécessaire'
];
severity = 'warning';
} else if (c === 'P0100' || c === 'P0102' || c === 'P0103') {
meaning = 'Débitmètre d\'air massique (MAF) : Signal hors tolérance.';
causes = [
'Filament du débitmètre encrassé par des vapeurs grasses ou poussières',
'Faux contact sur la prise du débitmètre',
'Prise d\'air directe avant ou après le débitmètre'
];
symptoms = ['Moteur qui étouffe à la moindre accélération', 'Accélérations saccadées', 'Consommation élevée'];
solutions = [
'Nettoyer le filament du débitmètre avec un spray spécial MAF (sans le toucher)',
'Vérifier la connectique 12V/5V et la masse'
];
severity = 'warning';
} else if (c === 'P0335' || c === 'DF017' || c === 'DF007') {
meaning = 'Capteur de position vilebrequin (Capteur PMH) — Signal absent ou erratique [Panne n°1 Renault Symbol / Clio].';
causes = [
'Connecteur bleu à 2 voies du capteur PMH oxydé ou faux contact (maladie classique Symbol)',
'Aimant du capteur PMH recouvert de limaille de fer sur la cloche de boîte',
'Bobinage inductif du capteur PMH coupé ou en court-circuit'
];
symptoms = ['Démarreur tourne mais moteur ne démarre pas (à chaud ou à froid)', 'Coupures moteur brutales en roulant', 'Redémarrage possible après 15 min de refroidissement'];
solutions = [
'Démonter le capteur PMH (2 vis de 10) et nettoyer la tête magnétique',
'Resserrer et souder les fils du connecteur PMH (remplacer par kit faisceau modifié Renault 8200772182)',
'Remplacer le capteur PMH si la résistance est hors tolérance (normale : 200 à 250 Ohms)'
];
severity = 'critical';
} else if (c === 'P0087' || c === 'P0089' || c === 'DF053' || c === 'DF137') {
meaning = 'Pression rail Common Rail insuffisante [Panne critique Renault Symbol 1.5 dCi Delphi].';
causes = [
'Pompe haute pression Delphi DFP1 usée produisant de la limaille métallique dans le circuit',
'Filtre à gasoil colmaté ou présence d\'eau/air dans le circuit d\'alimentation',
'Retour de fuite excessif sur un ou plusieurs injecteurs Delphi',
'Actuateur de débit IMV marron sur la pompe Delphi grippé'
];
symptoms = ['Coupure moteur immédiate en forte accélération ou en côte', 'Voyant STOP + voyant moteur allumé rouge', 'Démarrage difficile le matin'];
solutions = [
'Contrôler impérativement la présence de limaille métallique au fond du filtre à gasoil avec un aimant',
'Effectuer un test de retour de fuite des 4 injecteurs avec des éprouvettes graduées',
'Remplacer le filtre à gasoil par un modèle d\'origine 2 microns (Purflux FCS770 / Delphi)'
];
severity = 'critical';
} else if (c === 'P0105' || c === 'DF004') {
meaning = 'Capteur de pression absolue d\'admission (MAP) : Signal hors tolérance [Symbol D4F / K7J].';
causes = [
'Prise d\'air sur le collecteur d\'admission au niveau du joint torique du capteur MAP',
'Capteur MAP encrassé par des résidus de vapeurs d\'huile moteur',
'Faisceau électrique coupé ou broche de masse oxydée'
];
symptoms = ['Trous à l\'accélération', 'Surconsommation d\'essence et fumées d\'échappement', 'Ralenti instable'];
solutions = [
'Vérifier l\'étanchéité du capteur sur le collecteur et remplacer le joint torique',
'Nettoyer le capteur au spray nettoyant sans contact',
'Mesurer la tension de sortie : ~4.8V contact mis, ~1.2V au ralenti'
];
severity = 'warning';
} else if (c === 'P0120' || c === 'P0220' || c === 'DF008' || c === 'DF009') {
meaning = 'Potentiomètre papillon / Pédale accélérateur : Signal incohérent [Symbol].';
causes = [
'Faux contact sur le connecteur du pédalier d\'accélérateur au-dessus des pieds',
'Pistes en graphite du potentiomètre usées ou encrassées',
'Connecteur du boîtier papillon motorisé oxydé'
];
symptoms = ['Voyant zig-zag orange allumé', 'Moteur bridé à 1200 tr/min (mode refuge)', 'Aucune réaction en appuyant sur l\'accélérateur'];
solutions = [
'Nettoyer le connecteur du pédalier au spray nettoyant contacts',
'Resserrer les broches du connecteur ou souder les fils en direct',
'Contrôler la course des deux pistes au multimètre (les valeurs doivent évoluer en opposition)'
];
severity = 'warning';
} else if (c === 'P0670' || c === 'DF025') {
meaning = 'Boîtier de commande préchauffage / Bougies coupées [Renault Symbol 1.5 dCi].';
causes = [
'Une ou plusieurs bougies de préchauffage grillées (résistance coupée)',
'Boîtier relais de préchauffage (Nagares) oxydé ou défaillant',
'Maxi-fusible de préchauffage dans le compartiment moteur grillé'
];
symptoms = ['Démarrage très difficile par temps froid en hiver', 'Fumée blanche au démarrage sentant le gasoil imbrûlé', 'Claquements moteur pendant 30 secondes'];
solutions = [
'Mesurer la résistance de chaque bougie au multimètre (normale : 0.6 à 1.0 Ohm)',
'Remplacer les bougies coupées (démontage impératif moteur chaud avec dégrippant)',
'Vérifier la commande 12V sortant du boîtier Nagares'
];
severity = 'warning';
} else if (c === 'P1602' || c === 'DF067') {
meaning = 'Antidémarrage UCH / Transpondeur clé non reconnu [Renault Symbol].';
causes = [
'Puce transpondeur PCF7946 dans la clé dessoudée après une chute',
'Bague réceptrice d\'antidémarrage autour du Neiman défectueuse',
'Défaut de synchronisation entre l\'UCH habitacle et le calculateur moteur'
];
symptoms = ['Voyant rouge rond d\'antidémarrage clignote très rapidement au contact', 'Démarreur tourne mais aucun démarrage', 'Moteur totalement verrouillé'];
solutions = [
'Tester immédiatement avec le second double de clé du véhicule',
'Ouvrir la coque de clé et ressouder la bobine transpondeur sur le circuit imprimé',
'Vérifier le connecteur de la bague Neiman sous le cache colonne de direction'
];
severity = 'critical';
} else if (c === 'P0505' || c === 'P0506' || c === 'P0507' || c === 'DF018') {
meaning = 'Régulation de ralenti défaillante : Régime anormal ou moteur qui cale.';
causes = [
'Moteur pas-à-pas de ralenti ou boîtier papillon encrassé par de la suie grasse',
'Prise d\'air parasite sur le collecteur d\'admission'
];
symptoms = ['Le moteur cale au stop ou au ralenti', 'Ralenti qui oscille continuellement'];
solutions = [
'Démonter et nettoyer le boîtier papillon et le conduit de ralenti au nettoyant frein',
'Réinitialiser les butées d\'apprentissage du papillon'
];
severity = 'warning';
} else if (c.startsWith('P1')) {
meaning = 'Code d\'erreur spécifique constructeur : ' + desc;
causes = ['Anomalie sur un actionneur ou capteur spécifique à la gestion moteur de la marque.'];
symptoms = ['Voyant moteur allumé ou anomalie de comportement.'];
solutions = ['Vérifier les données en direct et la connectique associée au composant.'];
severity = 'warning';
} else if (c.startsWith('C')) {
meaning = 'Système châssis / Freinage : ' + desc;
causes = ['Capteur de vitesse de roue ABS encrassé, cible magnétique abîmée ou fil coupé.'];
symptoms = ['Voyants ABS et ESP allumés, aide au freinage d\'urgence désactivée.'];
solutions = ['Nettoyer les capteurs ABS situés derrière les roues.'];
severity = 'warning';
} else if (c.startsWith('B')) {
meaning = 'Système carrosserie / Sécurité passive : ' + desc;
causes = ['Connecteur sous les sièges conducteur/passager déboîté, prétensionneur ou bague de volant.'];
symptoms = ['Voyant Airbag allumé en continu.'];
solutions = ['Vérifier et resserrer les connecteurs jaunes sous les sièges avant.'];
severity = 'critical';
} else if (c.startsWith('U')) {
meaning = 'Communication Réseau CAN : ' + desc;
causes = ['Baisse de tension batterie au démarrage, fusible défectueux ou faux contact sur le bus CAN.'];
symptoms = ['Plusieurs voyants allumés en cascade, aiguilles du compteur qui chutent.'];
solutions = ['Vérifier l\'état et la charge de la batterie 12V et les fusibles.'];
severity = 'warning';
} else {
meaning = desc || 'Anomalie enregistrée par le calculateur.';
causes = ['Dysfonctionnement d\'un capteur ou d\'un circuit électrique associé.'];
symptoms = ['Voyant Check Engine allumé.'];
solutions = ['Contrôler le câblage et les valeurs capteurs associées.'];
severity = 'warning';
}

return { meaning, causes, symptoms, solutions, severity };
}

async function fetchData() {
try {
const r = await fetch('/data');
if (!r.ok) throw new Error('HTTP '+r.status);
const d = await r.json();
set('i-proto',d.proto); set('i-baud',d.baud); set('i-elm',d.elm);
set('i-obd',d.obd_ready?'✓ Connecté':'✗ Non connecté');
// Marque inconnue du backend : décodage du VIN par le boîtier (constructeur, pays, année probable)
const vd = d.vin_make?`🚗 ${d.vin_make} · ${d.vin_country}${d.vin_year?' · '+d.vin_year+' (probable)':''} — VIN ${d.ecu_vin||d.vin}`:'';
const vl = d.make&&d.make!=='Inconnu'?`🚗 ${d.make} ${d.model} — ${d.year} — ${d.engine}`:(vd||'Véhicule non configuré → aller dans ⚙ Véhicule');
set('veh-label',vl+(d.odometer!=null?` · ${Math.floor(d.odometer).toLocaleString('fr-FR')} km`:''));
set('mfr-hint', d.mfr_count>0?`${d.mfr_count} codes P1 spécifiques ${d.make} disponibles`:'Codes SAE universels uniquement');
set('car-title',d.make&&d.make!=='Inconnu'?`🔧 ${d.make} ${d.model}`:'🔧 OBD-II Dashboard');
// null = valeur non lue → "—"
set('v-rpm',N(d.rpm,0)); set('v-spd',N(d.speed,0)); set('v-tmp',N(d.temp,0,'°'));
arc('a-rpm',(d.rpm||0)/8000); arc('a-spd',(d.speed||0)/260); arc('a-tmp',(d.temp||0)/130);
// Éco-conduite : conseil de passage de rapport calculé par le boîtier
const E={up:['🍃 ▲ Passez la vitesse supérieure','#1D9E75'],down:['🍃 ▼ Rétrogradez','#EF9F27'],softer:['🍃 Accélérez plus doucement','#EF9F27'],ok:['🍃 ✓ '+(d.gearbox==='auto'?'Conduite':'Régime')+' économique','#3B8BD4']}[d.eco_shift];
const eb=document.getElementById('eco');
if(eb){eb.style.display=E?'':'none';if(E){eb.textContent=E[0]+(d.eco_gear?' — '+(d.eco_gear==1?'1re':d.eco_gear+'e')+' ou plus à '+N(d.speed,0,' km/h'):'');eb.style.color=E[1];}}
// Freinages du trajet comptés par le boîtier (ralentissement d'après la vitesse, contacteur si réglé)
const bk=document.getElementById('brk');
if(bk){const on=d.decel!=null||d.bk_n>0||d.bk_on!=null;bk.style.display=on?'':'none';if(on)bk.textContent='🛑 Freinages du trajet : '+(d.bk_n||0)+(d.bk_hard?' dont '+d.bk_hard+' brusque'+(d.bk_hard>1?'s':''):'')+(d.bk_max!=null?' · dernier : '+N(d.bk_max,1,' m/s²')+(d.bk_ms?' en '+N(d.bk_ms/1000,1,' s'):''):'')+(d.bk_on==1?' · pédale appuyée':'')+(d.decel>0?' · ralentit de '+N(d.decel,1,' m/s²'):'');}
set('v-load',N(d.load,0,' %')); set('v-map',N(d.map,0,' kPa')); set('v-ign',N(d.ign,1,' °'));
set('v-maf',N(d.maf,1,' g/s')); set('v-o2',N(d.o2,3,' V'));
set('v-frp',N(d.frp,1,' bar')); set('v-stft',SG(d.stft,1,' %'));
set('v-ltft',SG(d.ltft,1,' %')); set('v-tps',N(d.tps,0,' %'));
set('v-bat',N(d.volt,2,' V')); set('v-fl',N(d.fuel_level,0,' %')); set('v-amb',N(d.amb_temp,0,'°C'));
dot('d-load',d.load==null?'':d.load<80?'ok':d.load<95?'w':'e');
dot('d-o2',d.o2==null?'':d.o2>0.1&&d.o2<0.95?'ok':'w');
dot('d-bat',d.volt==null?'':d.volt>=12.4?'ok':d.volt>=11.8?'w':'e');
dot('d-stft',d.stft==null?'':Math.abs(d.stft)<10?'ok':Math.abs(d.stft)<15?'w':'e');
dot('d-ltft',d.ltft==null?'':Math.abs(d.ltft)<10?'ok':Math.abs(d.ltft)<15?'w':'e');
set('ff-r',N(d.ff_rpm,0,' tr/min')); set('ff-s',N(d.ff_spd,0,' km/h'));
set('ff-t',N(d.ff_tmp,0,'°C')); set('ff-l',N(d.ff_load,0,' %'));
sys('s-mis','t-mis',d.sys_mis); sys('s-cat','t-cat',d.sys_cat);
sys('s-o2','t-o2',d.sys_o2); sys('s-egr','t-egr',d.sys_egr);
sys('s-evap','t-evap',d.sys_evap); sys('s-air','t-air',d.sys_air);
const hasDtc = d.dtc && d.dtc.length > 0;
const banner = document.getElementById('status-banner');
const title = document.getElementById('banner-title');
const sub = document.getElementById('banner-sub');
const dtcListContainer = document.getElementById('dtc-full-details-container');
const countBadge = document.getElementById('dtc-count-badge');
const db = document.getElementById('dtc-box');

set('dtc-count', hasDtc ? d.dtc.length : 0);
if (countBadge) countBadge.textContent = hasDtc ? (d.dtc.length + ' Défaut(s)') : '0 Défaut';
if (countBadge) countBadge.className = 'badge ' + (hasDtc ? 'e' : 'ok');

if (hasDtc) {
if (banner) {
banner.className = 'status-banner error';
const icon = banner.querySelector('.status-banner-icon');
if (icon) icon.textContent = '🚨';
if (title) title.textContent = 'DÉFAUT MOTEUR DÉTECTÉ : OUI (' + d.dtc.length + ' CODE(S) ACTIF(S))';
if (sub) sub.textContent = '⚠️ Anomalie détectée par le calculateur moteur. Le voyant Check Engine (MIL) est ALLUMÉ.';
}
if (db) {
db.innerHTML = d.dtc.map(c => `<div class="dtci ${DBODY[c.severity]||''}">
<div class="dtcc ${SEV[c.severity]||'info'}">${c.severity==='critical'?'🔴':c.severity==='warning'?'🟡':'🔵'} ${c.code}</div>
<div class="dtcd">${c.desc}</div><div class="dtcsys">${c.system}</div></div>`).join('');
}
if (dtcListContainer) {
dtcListContainer.innerHTML = d.dtc.map(c => {
const diag = getDtcDiagnostic(c.code, c.desc);
return `<div class="dtc-full-card ${diag.severity}">
<div class="dtc-full-header">
<span class="dtc-full-code" style="color:${diag.severity==='critical'?'#e24b4a':diag.severity==='warning'?'#ef9f27':'#3b8bd4'}">🔴 ${c.code}</span>
<span class="dtc-full-badge ${diag.severity}">${diag.severity}</span>
</div>
<div class="dtc-full-title">${diag.meaning}</div>

<div class="dtc-block">
<div class="dtc-block-label">🔍 Causes Fréquentes Possibles :</div>
<ul class="dtc-block-ul">${diag.causes.map(item => `<li>${item}</li>`).join('')}</ul>
</div>

<div class="dtc-block" style="margin-top:6px">
<div class="dtc-block-label">⚠️ Symptômes Observés au Volant :</div>
<ul class="dtc-block-ul">${diag.symptoms.map(item => `<li>${item}</li>`).join('')}</ul>
</div>

<div class="dtc-block" style="margin-top:6px">
<div class="dtc-block-label">🛠️ Solution &amp; Réparation Recommandée :</div>
<ul class="dtc-block-ul">${diag.solutions.map(item => `<li><strong>${item}</strong></li>`).join('')}</ul>
</div>
</div>`;
}).join('');
}
} else {
if (banner) {
banner.className = 'status-banner clean';
const icon = banner.querySelector('.status-banner-icon');
if (icon) icon.textContent = '✓';
if (title) title.textContent = 'DÉFAUT MOTEUR DÉTECTÉ : NON (Véhicule Sain)';
if (sub) sub.textContent = 'Calculateur moteur vierge de défauts. Voyant Check Engine (MIL) : ÉTEINT.';
}
if (db) db.innerHTML = '<div style="font-size:12px;color:#1d9e75;padding:6px 0">✓ Aucun code défaut</div>';
if (dtcListContainer) {
dtcListContainer.innerHTML = '<div style="font-size:13px;color:#1d9e75;padding:8px 0">✓ Le calculateur ne signale aucun dysfonctionnement. Tous les systèmes fonctionnent normalement.</div>';
}
}
document.getElementById('badge').className='badge ok';
document.getElementById('badge').textContent='Connecté';
set('st','MAJ: '+new Date().toLocaleTimeString()+' | RPM='+N(d.rpm,0)+' V='+N(d.speed,0,'km/h')+' T='+N(d.temp,0,'°C')+' Bat='+N(d.volt,1,'V'));
} catch(e) {
document.getElementById('badge').className='badge e';
document.getElementById('badge').textContent='Déconnecté';
set('st','Erreur: '+e.message);
}
}
fetchData();
setInterval(fetchData,1500);

async function clearDTC() {
if(!confirm('Effacer les codes défaut et enregistrer dans l\'historique ?')) return;
try {
const r = await fetch('/cleardtc');
const msg = await r.text();
alert((r.ok ? '✓ ' : '✗ ') + msg);
} catch(e){alert('✗ Erreur: '+e.message);}
}
</script>
</body></html>)HTML";

// ════════════════════════════════════════════════════════════════
//  Implémentation
// ════════════════════════════════════════════════════════════════

OBDWebServer::OBDWebServer(OBDState& state, DiagHistory& history)
  : _server(80), _ws(81), _state(state), _history(history) {}

void OBDWebServer::_sendCorsHeaders() {
  _server.sendHeader("Access-Control-Allow-Origin", "*");
  _server.sendHeader("Cache-Control", "no-cache");
}

// Actions qui modifient la voiture ou le boîtier : mot de passe atelier (HTTP Basic).
// Le navigateur affiche la fenêtre d'identification puis mémorise le mot de passe.
bool OBDWebServer::_requireAdmin() {
  if (_server.authenticate(WEB_ADMIN_USER, WEB_ADMIN_PASSWORD)) return true;
  _server.requestAuthentication(BASIC_AUTH, "ESP32-OBD atelier", "Mot de passe atelier requis");
  return false;
}

void OBDWebServer::begin() {
  _server.on("/",                 [this]{ _handleRoot(); });
  _server.on("/setup",            [this]{ _handleSetupPage(); });
  _server.on("/history",          [this]{ _handleHistoryPage(); });
  _server.on("/data",             [this]{ _handleData(); });
  _server.on("/history_data",     [this]{ _handleHistoryData(); });
  _server.on("/mfr_codes",        [this]{ _handleMfrCodes(); });
  _server.on("/set_vehicle",      [this]{ _handleSetVehicle(); });
  _server.on("/cleardtc",         [this]{ _handleClearDTC(); });
  _server.on("/clear_history",    [this]{ _handleClearHistory(); });
  _server.on("/reboot",           [this]{ _handleReboot(); });
  _server.on("/set_mode",         [this]{ _handleSetMode(); });
  _server.on("/set_brake",        [this]{ _handleSetBrake(); });
  _server.begin();

  // Démarrage serveur WebSocket sur port 81 (Télémétrie live haute fréquence)
  _ws.begin();
  _ws.onEvent([](uint8_t num, WStype_t type, uint8_t * payload, size_t length) {
    if (type == WStype_CONNECTED) {
      Serial.printf("[WS] Client #%u connecté sur ws://IP:81\n", num);
    } else if (type == WStype_DISCONNECTED) {
      Serial.printf("[WS] Client #%u déconnecté\n", num);
    }
  });

  Serial.println("[HTTP] Serveur démarré (12 routes) + WebSocket :81 actif");
}

void OBDWebServer::handle() {
  _server.handleClient();
  _ws.loop();
}

void OBDWebServer::handleWs() {
  _ws.loop();
}

void OBDWebServer::broadcastState(const OBDState& state) {
  if (_ws.connectedClients() > 0) {
    String json = _buildJson();
    _ws.broadcastTXT(json);
  }
}

void OBDWebServer::_handleRoot() {
  _sendCorsHeaders();
  _server.send_P(200, "text/html", DASHBOARD_HTML);
}

void OBDWebServer::_handleSetupPage() {
  _sendCorsHeaders();
  String html;
  html.reserve(8192);
  html += FPSTR(SETUP_HTML);
  html += FPSTR(COMMON_CSS);
  html += FPSTR(SETUP_HTML2);
  _server.send(200, "text/html", html);
}

void OBDWebServer::_handleHistoryPage() {
  _sendCorsHeaders();
  String html;
  html.reserve(8192);
  html += FPSTR(HISTORY_HTML);
  html += FPSTR(COMMON_CSS);
  html += FPSTR(HISTORY_HTML2);
  _server.send(200, "text/html", html);
}

void OBDWebServer::_handleData() {
  _sendCorsHeaders();
  _server.send(200, "application/json", _buildJson());
}

void OBDWebServer::_handleHistoryData() {
  _sendCorsHeaders();
  // Construire JSON historique enrichi avec descriptions DTC
  String out = "[";
  for (int i = 0; i < _history.count(); i++) {
    const DiagSession* s = _history.get(i);
    if (!s) continue;
    if (i > 0) out += ",";
    out += "{";
    out += "\"ts\":\""       + s->timestamp   + "\",";
    out += "\"make\":\""     + s->make        + "\",";
    out += "\"model\":\""    + s->model       + "\",";
    out += "\"year\":\""     + s->year        + "\",";
    out += "\"engine\":\""   + s->engine      + "\",";
    out += "\"protocol\":\"" + s->protocol    + "\",";
    out += "\"baud\":"       + String(s->baud)       + ",";
    out += "\"rpm\":"        + jsonNum(s->rpm)          + ",";
    out += "\"speed\":"      + jsonNum(s->speed)        + ",";
    out += "\"temp\":"       + jsonNum(s->temp)         + ",";
    out += "\"volt\":"       + jsonNum(s->battVolt, 2)  + ",";
    out += "\"load\":"       + jsonNum(s->engineLoad)   + ",";
    out += "\"dtc_count\":"  + String(s->dtcCount)   + ",";
    out += "\"cleared\":"    + String(s->cleared?"true":"false") + ",";
    // DTC enrichis avec descriptions
    out += "\"dtc\":" + _buildDtcArrayFrom(s->dtcJson, s->make);
    out += "}";
  }
  out += "]";
  _server.send(200, "application/json", out);
}

void OBDWebServer::_handleMfrCodes() {
  _sendCorsHeaders();
  String make = _server.arg("make");
  if (make.isEmpty()) { _server.send(200, "application/json", "[]"); return; }
  _server.send(200, "application/json", getAllMfrDtcJson(make));
}

void OBDWebServer::_handleSetVehicle() {
  _sendCorsHeaders();
  if (!_requireAdmin()) return;
  if (_server.method() != HTTP_POST) {
    _server.send(405, "text/plain", "Method Not Allowed");
    return;
  }
  String body = _server.arg("plain");
  JsonDocument doc;
  if (deserializeJson(doc, body) != DeserializationError::Ok) {
    _server.send(400, "text/plain", "Bad JSON");
    return;
  }
  _state.vehicle.make          = doc["make"].as<String>();
  _state.vehicle.model         = doc["model"].as<String>();
  _state.vehicle.year          = doc["year"].as<String>();
  _state.vehicle.fuelType      = doc["fuel"].as<String>();
  _state.vehicle.engine        = doc["engine"].as<String>();
  _state.vehicle.cylinderCount = doc["cyl"] | 4;
  if (doc["gearbox"].is<const char*>()) _state.vehicle.automatic = doc["gearbox"] == "auto";
  if (doc["gears"].is<int>())           _state.vehicle.gears = constrain(doc["gears"].as<int>(), 0, 7);
  if (doc["vin"].is<String>())     _state.vehicle.vin     = doc["vin"].as<String>();
  if (doc["lsig"].is<const char*>()) setLeverSignal(_state, doc["lsig"].as<String>());   // levier de boîte (backend)
  if (doc["bsig"].is<const char*>() && _brakeHandler) _brakeHandler(doc["bsig"].as<String>());   // contacteur de frein
  if (doc["country"].is<String>()) _state.vehicle.country = doc["country"].as<String>();
  if (doc["plant"].is<String>())   _state.vehicle.plant   = doc["plant"].as<String>();
  Serial.printf("[VEH] %s %s %s (VIN: %s) — %s — %d cyl\n",
    _state.vehicle.make.c_str(), _state.vehicle.model.c_str(),
    _state.vehicle.year.c_str(), _state.vehicle.vin.c_str(),
    _state.vehicle.engine.c_str(), _state.vehicle.cylinderCount);
  _server.send(200, "text/plain", "OK");
}

void OBDWebServer::_handleClearDTC() {
  _sendCorsHeaders();
  if (!_requireAdmin()) return;
  if (!_clearHandler) {
    _server.send(503, "text/plain", "Effacement indisponible");
    return;
  }
  // L'historique est enregistré par le handler AVANT l'envoi du mode 04
  String msg;
  bool ok = _clearHandler(msg);
  broadcastState(_state);
  _server.send(ok ? 200 : 409, "text/plain", msg);
}

void OBDWebServer::_handleSetMode() {
  _sendCorsHeaders();
  if (!_requireAdmin()) return;
  const int mode = ELM327::modeFromKey(_server.arg("mode"));
  if (mode < 0) {
    _server.send(400, "text/plain", "Mode inconnu (uart, bt ou auto)");
    return;
  }
  if (_modeHandler) _modeHandler(mode);   // appliqué dans loop() : la réponse part tout de suite
  _server.send(200, "text/plain", String("Mode ") + ELM327::modeKey(mode) + " : reconnexion en cours");
}

// Contacteur de frein : /set_brake?sig=7E0:22XXXX:0:01 (vide = plus de lecture), voir setBrakeSignal
void OBDWebServer::_handleSetBrake() {
  _sendCorsHeaders();
  if (!_requireAdmin()) return;
  if (!_brakeHandler || !_brakeHandler(_server.arg("sig"))) {
    _server.send(400, "text/plain", "✗ Format invalide : calculateur:requête[:octet:masque[:valeur]], "
                                    "ex. 7E0:22XXXX ou 7E0:22XXXX:0:01 (lecture seule : services 21 et 22)");
    return;
  }
  broadcastState(_state);
  String msg = "✓ Lecture du contacteur arrêtée";
  if (_state.brakeSig.length()) msg = "✓ Enregistré : " + _state.brakeSig;
  _server.send(200, "text/plain", msg);
}

void OBDWebServer::_handleClearHistory() {
  _sendCorsHeaders();
  if (!_requireAdmin()) return;
  _history.clearAll();
  _server.send(200, "text/plain", "OK");
}

void OBDWebServer::_handleReboot() {
  if (!_requireAdmin()) return;
  _server.send(200, "text/plain", "Reboot...");
  delay(500);
  ESP.restart();
}

// ─── Construire tableau DTC enrichi ───────────────────────────
String OBDWebServer::_buildDtcArray() {
  // Détail par calculateur : statut (confirmé / en attente / permanent), ECU, origine OBD ou UDS
  String out = "[";
  bool first = true;
  for (const auto& d : _state.dtcDetails) {
    DtcEntry e = parseDtcEntry(d.code, _state.vehicle.make);
    if (!first) out += ",";
    first = false;
    char ftb[4];
    snprintf(ftb, sizeof(ftb), "%02X", d.ftb);
    out += "{\"code\":\"" + e.code + "\","
           "\"desc\":\"" + e.description + "\","
           "\"severity\":\"" + e.severity + "\","
           "\"system\":\"" + e.system + "\","
           "\"status\":\"" + d.status + "\","
           "\"ecu\":\"" + d.ecu + "\","
           "\"ecu_name\":\"" + d.ecuName + "\","
           "\"origin\":\"" + d.origin + "\","
           "\"ftb\":\"" + String(ftb) + "\"}";
  }
  return out + "]";
}

String OBDWebServer::_buildDtcArrayFrom(const String& dtcJson, const String& make) {
  String out = "[";
  if (dtcJson.length() <= 2) return out + "]";
  String tmp = dtcJson.substring(1, dtcJson.length() - 1);
  bool first = true;
  while (tmp.length() > 2) {
    int q1 = tmp.indexOf('"');
    int q2 = tmp.indexOf('"', q1 + 1);
    if (q1 < 0 || q2 < 0) break;
    String code = tmp.substring(q1 + 1, q2);
    tmp = (tmp.length() > q2 + 2) ? tmp.substring(q2 + 2) : "";
    // Résoudre avec connaissance du constructeur
    DtcEntry e = parseDtcEntry(code, make);
    if (!first) out += ",";
    out += "{\"code\":\"" + e.code + "\","
           "\"desc\":\""  + e.description + "\","
           "\"severity\":\"" + e.severity + "\","
           "\"system\":\""   + e.system   + "\"}";
    first = false;
  }
  return out + "]";
}

// ─── Timestamp simple (uptime) ────────────────────────────────
String OBDWebServer::_buildTimestamp() {
  unsigned long ms = millis();
  unsigned long s  = ms / 1000;
  unsigned long m  = s  / 60;
  unsigned long h  = m  / 60;
  char buf[32];
  snprintf(buf, sizeof(buf), "Uptime %02lu:%02lu:%02lu", h % 24, m % 60, s % 60);
  return String(buf);
}

// ─── JSON principal /data ─────────────────────────────────────
String OBDWebServer::_buildJson() {
  const LiveData&     l = _state.live;
  const FreezeFrame&  f = _state.freeze;
  const SystemStatus& s = _state.systems;
  const VehicleProfile& v = _state.vehicle;
  int mfrCount = getMfrDtcCount(v.make);

  String j = "{";
  // Valeur non lue = null (jamais 0 ni une ancienne valeur)
  j += "\"rpm\":"       + jsonNum(l.rpm)             + ",";
  j += "\"speed\":"     + jsonNum(l.speed)           + ",";
  j += "\"temp\":"      + jsonNum(l.coolantTemp)     + ",";
  j += "\"load\":"      + jsonNum(l.engineLoad)      + ",";
  j += "\"map\":"       + jsonNum(l.mapKpa)          + ",";
  j += "\"ign\":"       + jsonNum(l.ignTiming, 1)    + ",";
  j += "\"tps\":"       + jsonNum(l.throttle)        + ",";
  j += "\"stft\":"      + jsonNum(l.stft, 1)         + ",";
  j += "\"ltft\":"      + jsonNum(l.ltft, 1)         + ",";
  j += "\"o2\":"        + jsonNum(l.o2Voltage, 3)    + ",";
  j += "\"volt\":"      + jsonNum(l.battVolt, 2)     + ",";
  j += "\"maf\":"       + jsonNum(l.mafGrams, 1)     + ",";
  j += "\"fuel_level\":" + jsonNum(l.fuelLevel)      + ",";
  j += "\"amb_temp\":"  + jsonNum(l.ambientTemp)     + ",";
  j += "\"oil_temp\":"  + jsonNum(l.oilTemp)         + ",";
  j += "\"frp\":"       + jsonNum(l.fuelRailPres / 100.0f, 1) + ",";   // kPa → bar
  j += "\"odometer\":"  + jsonNum(l.odometerKm, 1)   + ",";
  j += "\"tq\":"        + jsonNum(l.torquePct)       + ",";   // couple réel, % (01 62)
  j += "\"tq_ref\":"    + jsonNum(l.refTorque)       + ",";   // couple de référence, N·m (01 63)
  if (l.gearA4) { char a4[9]; snprintf(a4, sizeof(a4), "%08lX", (unsigned long)l.gearA4); j += "\"a4\":\"" + String(a4) + "\","; }   // km lus dans la voiture (01 A6), null sinon
  // Levier de boîte : lecture réglée par le backend, état et réponse brute (backend seulement)
  j += "\"lsig\":\"" + _state.leverSig + "\",";
  if (l.leverSt) j += "\"lv_st\":" + String(l.leverSt) + ",\"lv\":\"" + l.leverData + "\",";
  // Freinage : contacteur (réglage, état, réponse brute, pédale) et freinages du trajet
  j += "\"bsig\":\"" + _state.brakeSig + "\",";
  if (l.brakeSt) j += "\"bk_st\":" + String(l.brakeSt) + ",\"bk\":\"" + l.brakeData + "\",";
  if (l.brakeOn >= 0) j += "\"bk_on\":" + String(l.brakeOn) + ",";
  j += "\"decel\":" + jsonNum(l.decel, 1) + ",\"bk_n\":" + String(l.brakeCount) + ",\"bk_hard\":" +
       String(l.brakeHard) + ",\"bk_max\":" + jsonNum(l.brakeMax, 1) + ",\"bk_ms\":" + String(l.brakeMs) + ",";
  j += "\"ff_rpm\":"    + jsonNum(f.rpm)             + ",";
  j += "\"ff_spd\":"    + jsonNum(f.speed)           + ",";
  j += "\"ff_tmp\":"    + jsonNum(f.temp)            + ",";
  j += "\"ff_load\":"   + jsonNum(f.load)            + ",";
  j += "\"ff_dtc\":\""   + f.dtc + "\",";
  j += "\"mil\":"       + String(_state.milOn ? "true" : "false") + ",";
  j += "\"ecu_dtc_count\":" + String(_state.ecuDtcCount) + ",";
  j += "\"ecus\":"      + String(_state.ecuCount) + ",";
  j += "\"readiness_known\":" + String(_state.readinessKnown ? "true" : "false") + ",";
  j += "\"diesel\":"    + String(s.diesel ? "true" : "false") + ",";
  j += "\"sys_mis\":"   + String(s.misfireOk ?"true":"false") + ",";
  j += "\"sys_cat\":"   + String(s.catalystOk?"true":"false") + ",";
  j += "\"sys_o2\":"    + String(s.o2Ok      ?"true":"false") + ",";
  j += "\"sys_egr\":"   + String(s.egrOk     ?"true":"false") + ",";
  j += "\"sys_evap\":"  + String(s.evapOk    ?"true":"false") + ",";
  j += "\"sys_air\":"   + String(s.airOk     ?"true":"false") + ",";
  j += "\"obd_ready\":" + String(_state.obdReady?"true":"false") + ",";
  j += "\"engine_running\":" + String(_state.engineRunning?"true":"false") + ",";
  j += "\"eco_shift\":\"" + String(EcoDrive::key((ShiftAdvice)_state.ecoShift)) + "\",";   // up | down | ok | ""
  j += "\"eco_gear\":"    + String(_state.ecoGear) + ",";   // rapport le plus bas conseillé à cette vitesse, 0 = aucun
  j += "\"gearbox\":\""   + String(v.automatic ? "auto" : "manual") + "\",";
  j += "\"gears\":"       + String(v.gears) + ",";   // nombre de rapports, 0 = non renseigné
  j += "\"conn_mode\":\"" + _state.connMode + "\",";
  j += "\"obd_mode\":\"" + String(ELM327::modeKey(_state.connSetting)) + "\",";
  j += "\"bt_error\":\"" + _state.btError + "\",";
  j += "\"obd_hint\":\"" + _state.obdHint + "\",";
  j += "\"ip\":\"" + (WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String("")) + "\",";
  j += "\"baud\":"      + String(_state.baud)        + ",";
  j += "\"proto\":\""   + _state.protocol  + "\","   ;
  j += "\"elm\":\""     + _state.elmVersion + "\",";
  j += "\"vin\":\""     + v.vin      + "\",";
  j += "\"ecu_vin\":\"" + _state.ecuVin + "\",";   // lu dans la voiture (vin peut venir de l'application)
  {
    // Décodage du VIN par le boîtier (hors ligne) : constructeur, pays, année probable
    const String& vv = _state.ecuVin.length() == 17 ? _state.ecuVin : v.vin;
    const VinInfo vi = vin::decode(vv, _state.protoNum >= 1 && _state.protoNum <= 5);
    j += "\"vin_make\":\""    + String(vi.make ? vi.make : "") + "\",";
    j += "\"vin_country\":\"" + String(vi.country ? vi.country : "") + "\",";
    j += "\"vin_year\":"      + String(vi.year) + ",";
    j += "\"vin_check\":"     + String(vi.checkOk ? "true" : "false") + ",";
  }
  // Mode 06 : [moniteur, test, unité, valeur, min, max] bruts ; le backend applique l'unité
  j += "\"m06\":[";
  for (size_t i = 0; i < _state.mode06.size(); i++) {
    const Mode06Test& t = _state.mode06[i];
    if (i) j += ",";
    j += "[" + String(t.mid) + "," + String(t.tid) + "," + String(t.uas) + "," + String(t.value) +
         "," + String(t.min) + "," + String(t.max) + "]";
  }
  j += "],";
  j += "\"diag_seq\":"  + String(_state.diagSeq) + ",";
  // Calculateurs : [nom, adresse, état (0 muet, 1 lu, 2 défauts refusés), référence, [[code, ftb, statut]…],
  // réponse brute au 19 02, durée ms, adresse de réponse] ; mod_ecus / mod_ms : détail de la lecture
  j += "\"mod_seq\":"   + String(_state.modSeq) + ",";
  j += "\"mod_err\":\"" + _state.modError + "\",";
  j += "\"mod_ecus\":\"" + _state.modEcus + "\",";
  j += "\"mod_ms\":"    + String(_state.modMs) + ",";
  j += "\"mods\":[";
  for (size_t i = 0; i < _state.modules.size(); i++) {
    const ModuleResult& m = _state.modules[i];
    if (i) j += ",";
    j += "[\"" + m.id + "\"," + String(m.tx) + "," + String(m.st) + ",\"" + m.part + "\",[";
    for (size_t k = 0; k < m.dtcs.size(); k++) {
      if (k) j += ",";
      j += "[\"" + m.dtcs[k].code + "\"," + String(m.dtcs[k].ftb) + "," + String(m.dtcs[k].status) + "]";
    }
    j += "],\"" + m.raw + "\"," + String(m.ms) + "," + String(m.rx) + "]";
  }
  j += "],";
  // Dernier effacement demandé par le site : [adresse ("0" = tout), code UDS, résultat, NRC]
  j += "\"clr_seq\":"   + String(_state.clearSeq) + ",";
  j += "\"clr_msg\":\"" + _state.clearMsg + "\",";
  j += "\"clr\":[";
  for (size_t i = 0; i < _state.clearRes.size(); i++) {
    const ClearTarget& t = _state.clearRes[i];
    if (i) j += ",";
    j += "[\"" + String(t.tx, HEX) + "\"," + String(t.dtc) + "," + String((int)t.res) + "," + String((int)t.nrc) + "]";
  }
  j += "],";
  j += "\"country\":\"" + v.country  + "\",";
  j += "\"plant\":\""   + v.plant    + "\",";
  j += "\"make\":\""    + v.make     + "\",";
  j += "\"model\":\""   + v.model    + "\",";
  j += "\"year\":\""    + v.year     + "\",";
  j += "\"engine\":\""  + v.engine   + "\",";
  j += "\"fuel\":\""    + v.fuelType + "\",";
  j += "\"cyl\":"       + String(v.cylinderCount) + ",";
  j += "\"mfr_count\":" + String(mfrCount)        + ",";
  j += "\"hist_count\":" + String(_history.count()) + ",";
  j += "\"dtc\":"       + _buildDtcArray();
  j += "}";
  return j;
}
