#include "dtc_lookup.h"
#include "config.h"

// ═══════════════════════════════════════════════════════════════
//  dtc_lookup.cpp — Base universelle DTC SAE J2012 / ISO 15031-6
//
//  Structure : code → {description, severity, système}
//  P0xxx = OBD générique moteur/emissions
//  P1xxx = Constructeur (générique commun)
//  P2xxx = OBD générique (post-2002)
//  P3xxx = OBD combiné/constructeur
//  C0xxx = Châssis
//  B0xxx = Carrosserie
//  U0xxx = Réseau/communication
// ═══════════════════════════════════════════════════════════════

struct DtcRecord {
  const char* code;
  const char* desc;
  const char* severity; // "critical" | "warning" | "info"
  const char* system;
};

#if DTC_DESCRIPTIONS
// ─── Table principale P0xxx ───────────────────────────────────
static const DtcRecord P0_TABLE[] = {
  // Carburant et mélange air/carburant
  {"P0001","Controle debit carburant - Circuit ouvert","warning","fuel"},
  {"P0002","Controle debit carburant - Plage/perf","warning","fuel"},
  {"P0003","Controle debit carburant - Circuit faible","warning","fuel"},
  {"P0004","Controle debit carburant - Circuit haut","warning","fuel"},
  {"P0005","Vanne arret carburant - Circuit ouvert","critical","fuel"},
  {"P0006","Vanne arret carburant - Circuit faible","critical","fuel"},
  {"P0007","Vanne arret carburant - Circuit haut","critical","fuel"},
  {"P0008","Position arbre a cames moteur A - Circuit","warning","engine"},
  {"P0009","Position arbre a cames moteur A - Plage","warning","engine"},
  {"P0010","Actionneur arbre a cames position A - Circuit","warning","engine"},
  {"P0011","Arbre a cames position A trop avance B1","warning","engine"},
  {"P0012","Arbre a cames position A trop retarde B1","warning","engine"},
  {"P0013","Arbre a cames position B actionneur circuit B1","warning","engine"},
  {"P0014","Arbre a cames position B trop avance B1","warning","engine"},
  {"P0015","Arbre a cames position B trop retarde B1","warning","engine"},
  {"P0016","Arbre a cames position A correlation vilebrequin B1","warning","engine"},
  {"P0017","Arbre a cames position B correlation vilebrequin B1","warning","engine"},
  {"P0018","Arbre a cames position A correlation vilebrequin B2","warning","engine"},
  {"P0019","Arbre a cames position B correlation vilebrequin B2","warning","engine"},
  {"P0020","Actionneur arbre a cames position A circuit B2","warning","engine"},
  {"P0021","Arbre a cames position A trop avance B2","warning","engine"},
  {"P0022","Arbre a cames position A trop retarde B2","warning","engine"},
  // MAF
  {"P0100","Capteur debit massique air - Dysfonctionnement","warning","air"},
  {"P0101","Capteur debit massique air - Plage/performance","warning","air"},
  {"P0102","Capteur debit massique air - Signal bas","warning","air"},
  {"P0103","Capteur debit massique air - Signal haut","warning","air"},
  {"P0104","Capteur debit massique air - Circuit intermittent","warning","air"},
  // MAP / Pression admission
  {"P0105","Capteur pression absolue admission - Dysfonctionnement","warning","air"},
  {"P0106","Capteur pression absolue admission - Plage/performance","warning","air"},
  {"P0107","Capteur pression absolue admission - Signal bas","warning","air"},
  {"P0108","Capteur pression absolue admission - Signal haut","warning","air"},
  {"P0109","Capteur pression absolue admission - Intermittent","warning","air"},
  // Température air admission
  {"P0110","Capteur temperature air admission - Dysfonctionnement","info","air"},
  {"P0111","Capteur temperature air admission - Plage/performance","info","air"},
  {"P0112","Capteur temperature air admission - Signal bas","info","air"},
  {"P0113","Capteur temperature air admission - Signal haut","info","air"},
  {"P0114","Capteur temperature air admission - Intermittent","info","air"},
  // Température liquide refroidissement
  {"P0115","Capteur temperature liquide moteur - Dysfonctionnement","warning","cooling"},
  {"P0116","Capteur temperature liquide moteur - Plage/performance","warning","cooling"},
  {"P0117","Capteur temperature liquide moteur - Signal bas","warning","cooling"},
  {"P0118","Capteur temperature liquide moteur - Signal haut","warning","cooling"},
  {"P0119","Capteur temperature liquide moteur - Intermittent","warning","cooling"},
  // Papillon
  {"P0120","Capteur papillon/pedale A - Dysfonctionnement","warning","throttle"},
  {"P0121","Capteur papillon/pedale A - Plage/performance","warning","throttle"},
  {"P0122","Capteur papillon/pedale A - Signal bas","warning","throttle"},
  {"P0123","Capteur papillon/pedale A - Signal haut","warning","throttle"},
  {"P0124","Capteur papillon/pedale A - Intermittent","warning","throttle"},
  {"P0125","Temperature insuffisante boucle fermee carburant","warning","fuel"},
  {"P0126","Temperature insuffisante thermostat","warning","cooling"},
  {"P0127","Temperature air admission trop haute","warning","air"},
  {"P0128","Temperature moteur en dessous plage thermostat","warning","cooling"},
  {"P0129","Pression barometrique basse","info","sensors"},
  // Sondes O2
  {"P0130","Sonde O2 B1S1 - Dysfonctionnement","warning","emissions"},
  {"P0131","Sonde O2 B1S1 - Circuit faible","warning","emissions"},
  {"P0132","Sonde O2 B1S1 - Circuit haut","warning","emissions"},
  {"P0133","Sonde O2 B1S1 - Reponse lente","warning","emissions"},
  {"P0134","Sonde O2 B1S1 - Pas d activite","warning","emissions"},
  {"P0135","Sonde O2 B1S1 - Rechauffeur defaillant","warning","emissions"},
  {"P0136","Sonde O2 B1S2 - Circuit","warning","emissions"},
  {"P0137","Sonde O2 B1S2 - Signal faible","warning","emissions"},
  {"P0138","Sonde O2 B1S2 - Signal haut","warning","emissions"},
  {"P0139","Sonde O2 B1S2 - Reponse lente","warning","emissions"},
  {"P0140","Sonde O2 B1S2 - Pas d activite","warning","emissions"},
  {"P0141","Sonde O2 B1S2 - Rechauffeur defaillant","warning","emissions"},
  {"P0142","Sonde O2 B1S3 - Circuit","warning","emissions"},
  {"P0143","Sonde O2 B1S3 - Signal faible","warning","emissions"},
  {"P0144","Sonde O2 B1S3 - Signal haut","warning","emissions"},
  {"P0145","Sonde O2 B1S3 - Reponse lente","warning","emissions"},
  {"P0146","Sonde O2 B1S3 - Pas d activite","warning","emissions"},
  {"P0147","Sonde O2 B1S3 - Rechauffeur defaillant","warning","emissions"},
  {"P0148","Pression carburant - Defaillance","critical","fuel"},
  {"P0149","Calage injection carburant","critical","fuel"},
  {"P0150","Sonde O2 B2S1 - Dysfonctionnement","warning","emissions"},
  {"P0151","Sonde O2 B2S1 - Circuit faible","warning","emissions"},
  {"P0152","Sonde O2 B2S1 - Circuit haut","warning","emissions"},
  {"P0153","Sonde O2 B2S1 - Reponse lente","warning","emissions"},
  {"P0154","Sonde O2 B2S1 - Pas d activite","warning","emissions"},
  {"P0155","Sonde O2 B2S1 - Rechauffeur defaillant","warning","emissions"},
  {"P0156","Sonde O2 B2S2 - Circuit","warning","emissions"},
  {"P0157","Sonde O2 B2S2 - Signal faible","warning","emissions"},
  {"P0158","Sonde O2 B2S2 - Signal haut","warning","emissions"},
  {"P0159","Sonde O2 B2S2 - Reponse lente","warning","emissions"},
  {"P0160","Sonde O2 B2S2 - Pas d activite","warning","emissions"},
  {"P0161","Sonde O2 B2S2 - Rechauffeur defaillant","warning","emissions"},
  // Corrections carburant
  {"P0170","Adaptation carburant B1 - Defaillance","warning","fuel"},
  {"P0171","Melange trop pauvre banque 1","warning","fuel"},
  {"P0172","Melange trop riche banque 1","warning","fuel"},
  {"P0173","Adaptation carburant B2 - Defaillance","warning","fuel"},
  {"P0174","Melange trop pauvre banque 2","warning","fuel"},
  {"P0175","Melange trop riche banque 2","warning","fuel"},
  // Évaporation carburant (EVAP)
  {"P0440","Systeme EVAP - Defaillance generale","warning","emissions"},
  {"P0441","Systeme EVAP - Flux de purge incorrect","warning","emissions"},
  {"P0442","Systeme EVAP - Fuite petite detectee","info","emissions"},
  {"P0443","Vanne purge EVAP - Circuit","warning","emissions"},
  {"P0444","Vanne purge EVAP - Circuit ouvert","warning","emissions"},
  {"P0445","Vanne purge EVAP - Circuit court","warning","emissions"},
  {"P0446","Vanne ventilation EVAP - Circuit","warning","emissions"},
  {"P0447","Vanne ventilation EVAP - Circuit ouvert","warning","emissions"},
  {"P0448","Vanne ventilation EVAP - Circuit court haut","warning","emissions"},
  {"P0449","Vanne ventilation EVAP - Intermittent","warning","emissions"},
  {"P0450","Capteur pression vapeur carburant - Defaillance","info","emissions"},
  {"P0451","Capteur pression vapeur carburant - Plage","info","emissions"},
  {"P0452","Capteur pression vapeur carburant - Signal bas","info","emissions"},
  {"P0453","Capteur pression vapeur carburant - Signal haut","info","emissions"},
  {"P0454","Capteur pression vapeur carburant - Intermittent","info","emissions"},
  {"P0455","Systeme EVAP - Fuite importante detectee","warning","emissions"},
  {"P0456","Systeme EVAP - Fuite tres petite detectee","info","emissions"},
  {"P0457","Systeme EVAP - Fuite bouchon remplissage","info","emissions"},
  // Vilebrequin / Position
  {"P0335","Capteur position vilebrequin A - Circuit","critical","engine"},
  {"P0336","Capteur position vilebrequin A - Plage","critical","engine"},
  {"P0337","Capteur position vilebrequin A - Signal bas","critical","engine"},
  {"P0338","Capteur position vilebrequin A - Signal haut","critical","engine"},
  {"P0339","Capteur position vilebrequin A - Intermittent","critical","engine"},
  {"P0340","Capteur position arbre a cames A - Circuit","warning","engine"},
  {"P0341","Capteur position arbre a cames A - Plage","warning","engine"},
  {"P0342","Capteur position arbre a cames A - Signal bas","warning","engine"},
  {"P0343","Capteur position arbre a cames A - Signal haut","warning","engine"},
  {"P0344","Capteur position arbre a cames A - Intermittent","warning","engine"},
  {"P0345","Capteur position arbre a cames A B2 - Circuit","warning","engine"},
  // Rates allumage
  {"P0300","Rates d allumage aleatoires/multiples","critical","engine"},
  {"P0301","Rate d allumage cylindre 1","critical","engine"},
  {"P0302","Rate d allumage cylindre 2","critical","engine"},
  {"P0303","Rate d allumage cylindre 3","critical","engine"},
  {"P0304","Rate d allumage cylindre 4","critical","engine"},
  {"P0305","Rate d allumage cylindre 5","critical","engine"},
  {"P0306","Rate d allumage cylindre 6","critical","engine"},
  {"P0307","Rate d allumage cylindre 7","critical","engine"},
  {"P0308","Rate d allumage cylindre 8","critical","engine"},
  {"P0309","Rate d allumage cylindre 9","critical","engine"},
  {"P0310","Rate d allumage cylindre 10","critical","engine"},
  {"P0311","Rate d allumage cylindre 11","critical","engine"},
  {"P0312","Rate d allumage cylindre 12","critical","engine"},
  // Allumage
  {"P0351","Bobine cylindre 1 - Circuit primaire/secondaire","warning","ignition"},
  {"P0352","Bobine cylindre 2 - Circuit primaire/secondaire","warning","ignition"},
  {"P0353","Bobine cylindre 3 - Circuit primaire/secondaire","warning","ignition"},
  {"P0354","Bobine cylindre 4 - Circuit primaire/secondaire","warning","ignition"},
  {"P0355","Bobine cylindre 5 - Circuit primaire/secondaire","warning","ignition"},
  {"P0356","Bobine cylindre 6 - Circuit primaire/secondaire","warning","ignition"},
  {"P0357","Bobine cylindre 7 - Circuit primaire/secondaire","warning","ignition"},
  {"P0358","Bobine cylindre 8 - Circuit primaire/secondaire","warning","ignition"},
  // Injection
  {"P0200","Circuit injecteur - Defaillance","critical","fuel"},
  {"P0201","Injecteur cylindre 1 - Circuit","critical","fuel"},
  {"P0202","Injecteur cylindre 2 - Circuit","critical","fuel"},
  {"P0203","Injecteur cylindre 3 - Circuit","critical","fuel"},
  {"P0204","Injecteur cylindre 4 - Circuit","critical","fuel"},
  {"P0205","Injecteur cylindre 5 - Circuit","critical","fuel"},
  {"P0206","Injecteur cylindre 6 - Circuit","critical","fuel"},
  {"P0207","Injecteur cylindre 7 - Circuit","critical","fuel"},
  {"P0208","Injecteur cylindre 8 - Circuit","critical","fuel"},
  // Ralenti
  {"P0500","Capteur vitesse vehicule - Defaillance","warning","sensors"},
  {"P0501","Capteur vitesse vehicule - Plage/performance","warning","sensors"},
  {"P0502","Capteur vitesse vehicule - Signal bas","warning","sensors"},
  {"P0503","Capteur vitesse vehicule - Intermittent/erratique/haut","warning","sensors"},
  {"P0504","Interrupteur frein A/B correlation","warning","brakes"},
  {"P0505","Systeme regulation ralenti - Defaillance","warning","engine"},
  {"P0506","Systeme regulation ralenti - Vitesse basse","warning","engine"},
  {"P0507","Systeme regulation ralenti - Vitesse haute","warning","engine"},
  {"P0508","Systeme regulation ralenti - Circuit faible","warning","engine"},
  {"P0509","Systeme regulation ralenti - Circuit haut","warning","engine"},
  // Catalyseur
  {"P0420","Catalyseur efficacite sous seuil banque 1","warning","emissions"},
  {"P0421","Catalyseur chauffe efficacite sous seuil banque 1","warning","emissions"},
  {"P0422","Catalyseur principal efficacite sous seuil banque 1","warning","emissions"},
  {"P0423","Catalyseur chauffe efficacite sous seuil banque 1 (2)","warning","emissions"},
  {"P0430","Catalyseur efficacite sous seuil banque 2","warning","emissions"},
  {"P0431","Catalyseur chauffe efficacite sous seuil banque 2","warning","emissions"},
  {"P0432","Catalyseur principal efficacite sous seuil banque 2","warning","emissions"},
  // EGR
  {"P0400","Debit EGR insuffisant","warning","emissions"},
  {"P0401","Debit EGR insuffisant detecte","warning","emissions"},
  {"P0402","Debit EGR excessif detecte","warning","emissions"},
  {"P0403","Circuit solenoide vanne EGR","warning","emissions"},
  {"P0404","Vanne EGR - Plage/performance","warning","emissions"},
  {"P0405","Capteur EGR A - Signal bas","warning","emissions"},
  {"P0406","Capteur EGR A - Signal haut","warning","emissions"},
  {"P0407","Capteur EGR B - Signal bas","warning","emissions"},
  {"P0408","Capteur EGR B - Signal haut","warning","emissions"},
  // Batterie / Charge
  {"P0560","Alimentation systeme - Plage/performance","warning","electrical"},
  {"P0561","Alimentation systeme - Instable","warning","electrical"},
  {"P0562","Alimentation systeme - Tension faible","critical","electrical"},
  {"P0563","Alimentation systeme - Tension haute","critical","electrical"},
  {"P0600","Communication CAN defaillante","critical","network"},
  // Pression carburant rail
  {"P0087","Pression carburant rail insuffisante","critical","fuel"},
  {"P0088","Pression carburant rail excessive","critical","fuel"},
  {"P0089","Regulateur pression carburant - Performance","critical","fuel"},
  {"P0090","Vanne regulatrice pression carburant - Circuit","critical","fuel"},
  {"P0091","Vanne regulatrice pression carburant - Signal bas","critical","fuel"},
  {"P0092","Vanne regulatrice pression carburant - Signal haut","critical","fuel"},
  // Turbo / Compresseur
  {"P0234","Turbo - Surboost","critical","boost"},
  {"P0235","Capteur pression turbo A - Circuit","warning","boost"},
  {"P0236","Capteur pression turbo A - Plage/performance","warning","boost"},
  {"P0237","Capteur pression turbo A - Signal bas","warning","boost"},
  {"P0238","Capteur pression turbo A - Signal haut","warning","boost"},
  {"P0239","Capteur pression turbo B - Circuit","warning","boost"},
  {"P0243","Vanne bypass turbo A - Circuit","warning","boost"},
  {"P0244","Vanne bypass turbo A - Plage","warning","boost"},
  {"P0245","Vanne bypass turbo A - Signal bas","warning","boost"},
  {"P0246","Vanne bypass turbo A - Signal haut","warning","boost"},
  {"P0247","Vanne bypass turbo B - Circuit","warning","boost"},
  // Diesel - Pression rail common rail
  {"P0190","Capteur pression rail carburant - Circuit","critical","fuel"},
  {"P0191","Capteur pression rail carburant - Plage","critical","fuel"},
  {"P0192","Capteur pression rail carburant - Signal bas","critical","fuel"},
  {"P0193","Capteur pression rail carburant - Signal haut","critical","fuel"},
  {"P0194","Capteur pression rail carburant - Intermittent","critical","fuel"},
  // Transmission automatique - basique
  {"P0700","Systeme controle boite automatique - Defaillance","warning","transmission"},
  {"P0701","Systeme controle boite automatique - Plage","warning","transmission"},
  {"P0702","Systeme controle boite automatique - Electrique","warning","transmission"},
  {"P0703","Interrupteur frein B - Circuit","warning","transmission"},
  {"P0705","Capteur position selecteur - Circuit","warning","transmission"},
  {"P0706","Capteur position selecteur - Plage","warning","transmission"},
  {"P0710","Capteur temperature fluide BV - Circuit","warning","transmission"},
  {"P0711","Capteur temperature fluide BV - Plage","warning","transmission"},
  {"P0712","Capteur temperature fluide BV - Signal bas","warning","transmission"},
  {"P0713","Capteur temperature fluide BV - Signal haut","warning","transmission"},
  {"P0715","Capteur vitesse turbine BV - Circuit","warning","transmission"},
  {"P0716","Capteur vitesse turbine BV - Plage","warning","transmission"},
  {"P0717","Capteur vitesse turbine BV - Pas de signal","warning","transmission"},
  {"P0720","Capteur vitesse sortie BV - Circuit","warning","transmission"},
  {"P0721","Capteur vitesse sortie BV - Plage","warning","transmission"},
  {"P0722","Capteur vitesse sortie BV - Pas de signal","warning","transmission"},
  {"P0730","Rapport incorrect","warning","transmission"},
  {"P0731","Rapport 1 incorrect","warning","transmission"},
  {"P0732","Rapport 2 incorrect","warning","transmission"},
  {"P0733","Rapport 3 incorrect","warning","transmission"},
  {"P0734","Rapport 4 incorrect","warning","transmission"},
  {"P0735","Rapport 5 incorrect","warning","transmission"},
  {"P0740","Embrayage convertisseur couple - Circuit","warning","transmission"},
  {"P0741","Embrayage convertisseur couple - Performance","warning","transmission"},
  {"P0742","Embrayage convertisseur couple - Bloque en marche","warning","transmission"},
  {"P0743","Embrayage convertisseur couple - Electrique","warning","transmission"},
  // Pédale accélérateur
  {"P2135","Position papillon/pedale corrélation","warning","throttle"},
  {"P2122","Capteur pedale accelerateur D - Signal bas","warning","throttle"},
  {"P2123","Capteur pedale accelerateur D - Signal haut","warning","throttle"},
  {"P2127","Capteur pedale accelerateur E - Signal bas","warning","throttle"},
  {"P2128","Capteur pedale accelerateur E - Signal haut","warning","throttle"},
  // Admission variable
  {"P0660","Collecteur admission - Vanne solenoide A B1 circuit ouvert","warning","engine"},
  {"P0661","Collecteur admission - Vanne solenoide A B1 signal bas","warning","engine"},
  {"P0662","Collecteur admission - Vanne solenoide A B1 signal haut","warning","engine"},
};

static const size_t P0_COUNT = sizeof(P0_TABLE) / sizeof(P0_TABLE[0]);

// ─── Table C0xxx (Châssis - ABS, ESP, Direction) ──────────────
static const DtcRecord C0_TABLE[] = {
  {"C0035","Vitesse roue avant gauche - Circuit","warning","chassis"},
  {"C0036","Vitesse roue avant gauche - Plage","warning","chassis"},
  {"C0040","Vitesse roue avant droite - Circuit","warning","chassis"},
  {"C0041","Vitesse roue avant droite - Plage","warning","chassis"},
  {"C0045","Vitesse roue arriere gauche - Circuit","warning","chassis"},
  {"C0046","Vitesse roue arriere gauche - Plage","warning","chassis"},
  {"C0050","Vitesse roue arriere droite - Circuit","warning","chassis"},
  {"C0051","Vitesse roue arriere droite - Plage","warning","chassis"},
  {"C0060","Modulateur pression frein avant gauche - Circuit","critical","brakes"},
  {"C0063","Modulateur pression frein avant gauche - Performance","critical","brakes"},
  {"C0070","Modulateur pression frein avant droit - Circuit","critical","brakes"},
  {"C0073","Modulateur pression frein avant droit - Performance","critical","brakes"},
  {"C0080","Modulateur pression frein arriere gauche - Circuit","critical","brakes"},
  {"C0083","Modulateur pression frein arriere gauche - Performance","critical","brakes"},
  {"C0090","Modulateur pression frein arriere droit - Circuit","critical","brakes"},
  {"C0093","Modulateur pression frein arriere droit - Performance","critical","brakes"},
  {"C0110","Moteur pompe ABS - Circuit","critical","brakes"},
  {"C0121","Vanne solenoide ABS - Circuit","critical","brakes"},
  {"C0131","Capteur pression ABS - Circuit","warning","brakes"},
  {"C0141","Circuit solenoide frein arriere gauche - Signal bas","warning","brakes"},
  {"C0142","Circuit solenoide frein arriere gauche - Signal haut","warning","brakes"},
  {"C0145","Circuit solenoide frein arriere droit - Signal bas","warning","brakes"},
  {"C0146","Circuit solenoide frein arriere droit - Signal haut","warning","brakes"},
  {"C0196","Capteur angle direction - Performance","info","chassis"},
  {"C0197","Capteur angle direction - Signal","info","chassis"},
  {"C0238","Capteur pression frein - Circuit","warning","brakes"},
  {"C0244","Capteur deceleration laterale - Circuit","warning","chassis"},
  {"C0245","Capteur deceleration laterale - Plage/performance","warning","chassis"},
  {"C0550","Module controle electronique - Defaillance","critical","chassis"},
  {"C0569","Systeme controle traction - Defaillance","warning","chassis"},
  {"C0710","Colonne de direction - Defaillance","warning","steering"},
  {"C0750","Palier direction - Defaillance","warning","steering"},
};
static const size_t C0_COUNT = sizeof(C0_TABLE) / sizeof(C0_TABLE[0]);

// ─── Table B0xxx (Carrosserie - Airbags, Vitres, Clim) ────────
static const DtcRecord B0_TABLE[] = {
  {"B0001","Allumeur airbag conducteur - Circuit","critical","safety"},
  {"B0002","Allumeur airbag conducteur - Signal bas","critical","safety"},
  {"B0003","Allumeur airbag conducteur - Signal haut","critical","safety"},
  {"B0010","Allumeur airbag passager - Circuit","critical","safety"},
  {"B0011","Allumeur airbag passager - Signal bas","critical","safety"},
  {"B0012","Allumeur airbag passager - Signal haut","critical","safety"},
  {"B0020","Allumeur rideau avant gauche - Circuit","critical","safety"},
  {"B0030","Allumeur rideau avant droit - Circuit","critical","safety"},
  {"B0051","Module airbag - Defaillance memoire","critical","safety"},
  {"B0082","Interrupteur desactivation airbag passager","info","safety"},
  {"B0084","Capteur choc frontal - Circuit","critical","safety"},
  {"B0085","Capteur choc lateral gauche - Circuit","critical","safety"},
  {"B0086","Capteur choc lateral droit - Circuit","critical","safety"},
  {"B0092","Circuit alimentation module airbag - Tension","warning","safety"},
  {"B0100","Circuit boucle retracteur ceinture conducteur","warning","safety"},
  {"B0101","Circuit boucle retracteur ceinture passager","warning","safety"},
  {"B1000","Module commande carrosserie - Defaillance","warning","body"},
  {"B1001","Interrupteur cle - Defaillance","info","body"},
  {"B1004","Eclairage habitacle - Circuit","info","body"},
  {"B1200","Module regulateur vitesse - Defaillance","warning","body"},
  {"B1206","Interrupteur regulateur vitesse - Signal bas","warning","body"},
  {"B1207","Interrupteur regulateur vitesse - Signal haut","warning","body"},
  {"B1300","Systeme acces sans cle - Defaillance","info","body"},
  {"B1309","Module cle - Defaillance","info","body"},
};
static const size_t B0_COUNT = sizeof(B0_TABLE) / sizeof(B0_TABLE[0]);

// ─── Table U0xxx (Réseau - CAN, LIN) ─────────────────────────
static const DtcRecord U0_TABLE[] = {
  {"U0001","Bus CAN haute vitesse - Defaillance communication","critical","network"},
  {"U0002","Bus CAN haute vitesse - Performance","critical","network"},
  {"U0010","Bus CAN vitesse medium - Defaillance","warning","network"},
  {"U0100","Communication perdue avec ECU moteur","critical","network"},
  {"U0101","Communication perdue avec TCM boite auto","critical","network"},
  {"U0102","Communication perdue avec module 4x4","warning","network"},
  {"U0103","Communication perdue avec module boite vitesses","warning","network"},
  {"U0109","Communication perdue avec module pompe carburant","warning","network"},
  {"U0110","Communication perdue avec module gestion moteur","critical","network"},
  {"U0121","Communication perdue avec module ABS/ESC","critical","network"},
  {"U0122","Communication perdue avec module controle vehicule","critical","network"},
  {"U0123","Communication perdue avec module capteur lacet","warning","network"},
  {"U0124","Communication perdue avec module capteur lateral","warning","network"},
  {"U0125","Communication perdue avec module multi-axe","warning","network"},
  {"U0126","Communication perdue avec module angle direction","warning","network"},
  {"U0128","Communication perdue avec module pression frein","warning","network"},
  {"U0131","Communication perdue avec direction assistee","warning","network"},
  {"U0140","Communication perdue avec module carrosserie BCM","warning","network"},
  {"U0141","Communication perdue avec BCM module 2","warning","network"},
  {"U0142","Communication perdue avec BCM module 3","warning","network"},
  {"U0151","Communication perdue avec module airbag","critical","network"},
  {"U0155","Communication perdue avec tableau de bord","warning","network"},
  {"U0159","Communication perdue avec module stationnement","info","network"},
  {"U0164","Communication perdue avec module climatisation","info","network"},
  {"U0168","Communication perdue avec module vehicule securite","warning","network"},
  {"U0184","Communication perdue avec module radio","info","network"},
  {"U0186","Communication perdue avec module audio","info","network"},
  {"U0196","Communication perdue avec module satellite","info","network"},
  {"U0300","Incompatibilite logiciel ECU interne","critical","network"},
  {"U0301","Incompatibilite logiciel module 2 interne","warning","network"},
};
static const size_t U0_COUNT = sizeof(U0_TABLE) / sizeof(U0_TABLE[0]);

// ─── Recherche dans une table ─────────────────────────────────
static const DtcRecord* findInTable(const DtcRecord* table, size_t count, const String& code) {
  for (size_t i = 0; i < count; i++) {
    if (code.equalsIgnoreCase(table[i].code)) return &table[i];
  }
  return nullptr;
}

// ─── Recherche globale ────────────────────────────────────────
static const DtcRecord* findDtc(const String& code) {
  if (code.startsWith("P0") || code.startsWith("P1") ||
      code.startsWith("P2") || code.startsWith("P3")) {
    const DtcRecord* r = findInTable(P0_TABLE, P0_COUNT, code);
    if (r) return r;
  }
  if (code.startsWith("C")) {
    const DtcRecord* r = findInTable(C0_TABLE, C0_COUNT, code);
    if (r) return r;
  }
  if (code.startsWith("B")) {
    const DtcRecord* r = findInTable(B0_TABLE, B0_COUNT, code);
    if (r) return r;
  }
  if (code.startsWith("U")) {
    const DtcRecord* r = findInTable(U0_TABLE, U0_COUNT, code);
    if (r) return r;
  }
  return nullptr;
}
#else
// Tables retirées (DTC_DESCRIPTIONS 0) : seulement la catégorie du code
static const DtcRecord* findDtc(const String&) { return nullptr; }
#endif

// ─── API publique ─────────────────────────────────────────────
String getDtcDescription(const String& code) {
  const DtcRecord* r = findDtc(code);
  if (r) return String(r->desc);
  // Fallback: déduire le type par préfixe
  if (code.startsWith("P0")) return "Code generique moteur/emissions SAE";
  if (code.startsWith("P1")) return "Code specifique constructeur moteur";
  if (code.startsWith("P2")) return "Code generique moteur OBD post-2002";
  if (code.startsWith("P3")) return "Code combine constructeur/SAE";
  if (code.startsWith("C"))  return "Code chassis (ABS/ESP/direction)";
  if (code.startsWith("B"))  return "Code carrosserie (airbag/electrique)";
  if (code.startsWith("U"))  return "Code reseau (CAN/communication)";
  return "Code inconnu - consulter documentation constructeur";
}

String getDtcSeverity(const String& code) {
  const DtcRecord* r = findDtc(code);
  if (r) return String(r->severity);
  if (code.startsWith("C0") || code.startsWith("U0")) return "warning";
  return "info";
}

String getDtcSystem(const String& code) {
  const DtcRecord* r = findDtc(code);
  if (r) return String(r->system);
  return "unknown";
}

#include "vehicle_dtc.h"

DtcEntry parseDtcEntry(const String& code, const String& make) {
  DtcEntry e;
  e.code = code;

  // Codes P1xxx : spécifiques constructeur
  if (code.startsWith("P1") && make.length() > 0 && make != "Inconnu") {
    e.description = getMfrDtcDescription(make, code);
    e.severity    = getMfrDtcSeverity(make, code);
    e.system      = getMfrDtcSystem(make, code);
  } else {
    e.description = getDtcDescription(code);
    e.severity    = getDtcSeverity(code);
    e.system      = getDtcSystem(code);
  }
  return e;
}
