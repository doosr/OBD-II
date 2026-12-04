// ═══════════════════════════════════════════════════════════════════════════════
//  BASE DE DONNÉES UNIVERSELLE VÉHICULES OBD-II — 98 MARQUES (A à Z) + ANNÉES
//  Couvre : Auto, Moto, Utilitaires / Poids Lourds, Sans Permis
//  Inclut : Modèles anciens et récents, Essence, Diesel, Hybride, Électrique, WMI
// ═══════════════════════════════════════════════════════════════════════════════

(function (global) {
  const m = (name, start, end, fuels, engines, protocol) => ({
    name,
    start,
    end,
    years: end >= 2026 ? `${start}–présent` : (start === end ? `${start}` : `${start}–${end}`),
    fuels: fuels || ['Essence'],
    engines: engines || '',
    protocol: protocol || (start >= 2008 ? 'OBD-II CAN (ISO 15765)' : start >= 2001 ? 'EOBD / KWP2000 / ISO 9141' : 'OBD-I / K-Line')
  });

  const CATALOG_PART_1 = [
    {
      id: 'abarth', name: 'Abarth', aliases: [], country: 'Italie', category: 'Auto', color: '#dc2626',
      wmi: ['ZFA'], protocols: 'CAN / KWP2000 / Marelli / Bosch ME7.9.10 & ME17.3',
      models: [
        m('Grande Punto Abarth', 2007, 2010, ['Essence'], '1.4 T-Jet 155-180 ch'),
        m('500 Abarth (312)', 2008, 2016, ['Essence'], '1.4 T-Jet 135-160 ch'),
        m('Punto Evo Abarth', 2010, 2014, ['Essence'], '1.4 MultiAir Turbo 165-180 ch'),
        m('595 / 595 Turismo / Competizione', 2012, 2024, ['Essence'], '1.4 T-Jet 145-180 ch'),
        m('695 / Biposto / Tributo / Rivale', 2010, 2024, ['Essence'], '1.4 T-Jet 180-190 ch'),
        m('124 Spider', 2016, 2020, ['Essence'], '1.4 MultiAir Turbo 170 ch'),
        m('500e (Électrique)', 2023, 2026, ['Électrique'], 'Moteur Électrique 155 ch (42 kWh)'),
        m('600e (Électrique)', 2024, 2026, ['Électrique'], 'Moteur Électrique 240-280 ch (54 kWh)')
      ]
    },
    {
      id: 'acura', name: 'Acura', aliases: [], country: 'Japon / USA', category: 'Auto', color: '#2563eb',
      wmi: ['19U', '19V', '2HN', '2HH', 'JH4', '5J8', '5FR'], protocols: 'OBD-II CAN / ISO 9141-2 / Honda HDS',
      models: [
        m('Integra (DC2 / DC5 / DE4)', 1994, 2026, ['Essence'], '1.8L B18 / 2.0L K20 / 1.5T / 2.0T'),
        m('Legend / RL / RLX', 1991, 2020, ['Essence', 'Hybride'], '3.2L / 3.5L / 3.7L V6'),
        m('CL', 1997, 2003, ['Essence'], '2.2L / 2.3L I4 / 3.0L / 3.2L V6'),
        m('TL (UA4 / UA5 / UA6 / UA8)', 1996, 2014, ['Essence'], '2.5L / 3.2L / 3.5L / 3.7L V6'),
        m('RSX (DC5)', 2002, 2006, ['Essence'], '2.0L i-VTEC K20A'),
        m('TSX (CL9 / CU2)', 2004, 2014, ['Essence'], '2.4L K24 / 3.5L V6'),
        m('MDX (YD1 / YD2 / YD3 / YD4)', 2001, 2026, ['Essence', 'Hybride'], '3.5L / 3.7L V6 / 3.0T Type S'),
        m('RDX (TB1 / TB3 / TC1)', 2007, 2026, ['Essence'], '2.3T / 3.5L V6 / 2.0T VTEC'),
        m('ZDX', 2010, 2026, ['Essence', 'Électrique'], '3.7L V6 (2010-13) / Ultium EV (2024+)'),
        m('ILX', 2013, 2022, ['Essence', 'Hybride'], '2.0L / 2.4L i-VTEC / 1.5L IMA'),
        m('TLX (UB1 / UB5)', 2015, 2026, ['Essence'], '2.4L / 3.5L V6 / 2.0T / 3.0T Type S'),
        m('NSX (NA1 / NA2 / NC1)', 1991, 2022, ['Essence', 'Hybride'], '3.0L / 3.2L V6 / 3.5L V6 Hybrid'),
        m('ADX', 2025, 2026, ['Essence'], '1.5T VTEC')
      ]
    },
    {
      id: 'alfa-romeo', name: 'Alfa Romeo', aliases: [], country: 'Italie', category: 'Auto', color: '#b91c1c',
      wmi: ['ZAR'], protocols: 'CAN / KWP2000 / AlfaOBD / SGW (2018+)',
      models: [
        m('145 / 146', 1994, 2001, ['Essence', 'Diesel'], '1.4-2.0 Twin Spark / 1.9 JTD'),
        m('155 / 164 / 166', 1992, 2007, ['Essence', 'Diesel'], '2.0 TS / 3.0 V6 Busso / 2.4 JTD'),
        m('GTV / Spider (916)', 1995, 2005, ['Essence'], '1.8-2.0 TS / 3.0-3.2 V6'),
        m('156', 1997, 2007, ['Essence', 'Diesel'], '1.6-2.0 TS / 2.5-3.2 V6 / 1.9-2.4 JTD'),
        m('147', 2000, 2010, ['Essence', 'Diesel'], '1.6-2.0 TS / 3.2 GTA / 1.9 JTDm'),
        m('GT', 2003, 2010, ['Essence', 'Diesel'], '1.8-2.0 JTS / 3.2 V6 / 1.9 JTDm'),
        m('159 / Brera / Spider (939)', 2005, 2011, ['Essence', 'Diesel'], '1.75 TBi / 2.2 JTS / 3.2 V6 / 1.9-2.4 JTDm'),
        m('MiTo (955)', 2008, 2018, ['Essence', 'Diesel', 'GPL'], '0.9 TwinAir / 1.4 MultiAir / 1.3-1.6 JTDm'),
        m('Giulietta (940)', 2010, 2020, ['Essence', 'Diesel', 'GPL'], '1.4 TB MultiAir / 1.75 TBi / 1.6-2.0 JTDm'),
        m('4C / 4C Spider', 2013, 2020, ['Essence'], '1.75 TBi 240 ch'),
        m('Giulia (952)', 2016, 2026, ['Essence', 'Diesel'], '2.0 Turbo / 2.9 V6 Bi-Turbo / 2.2 JTDm'),
        m('Stelvio (949)', 2017, 2026, ['Essence', 'Diesel'], '2.0 Turbo / 2.9 V6 QV / 2.2 JTDm'),
        m('Tonale (965)', 2022, 2026, ['Hybride', 'Diesel', 'Essence'], '1.5 MHEV / 1.3 PHEV Q4 / 1.6 Diesel'),
        m('Junior (ex-Milano)', 2024, 2026, ['Électrique', 'Hybride'], '1.2 Hybrid / EV 156-280 ch')
      ]
    },
    {
      id: 'alpine', name: 'Alpine', aliases: [], country: 'France', category: 'Auto', color: '#0284c7',
      wmi: ['VF1', 'VFA'], protocols: 'CAN Renault / DoIP (avec Passerelle SGW)',
      models: [
        m('A310 / GTA / A610', 1971, 1995, ['Essence'], 'V6 PRV / V6 Turbo'),
        m('A110 (Nouvelle génération)', 2017, 2026, ['Essence'], '1.8 TCe 252-300 ch'),
        m('A290 (Électrique)', 2024, 2026, ['Électrique'], '180-220 ch (52 kWh)'),
        m('A390 (Sport Fastback EV)', 2025, 2026, ['Électrique'], 'Tri-moteur Électrique AWD')
      ]
    },
    {
      id: 'aston-martin', name: 'Aston Martin', aliases: [], country: 'Royaume-Uni', category: 'Auto', color: '#059669',
      wmi: ['SCF'], protocols: 'OBD-II CAN / ISO 9141-2 / AMDS',
      models: [
        m('DB7', 1994, 2004, ['Essence'], '3.2L I6 Supercharged / 5.9L V12'),
        m('Vanquish (Mk1 / Mk2 / Mk3)', 2001, 2026, ['Essence'], '5.9L V12 / 5.2L V12 Twin-Turbo'),
        m('DB9', 2004, 2016, ['Essence'], '5.9L V12'),
        m('V8 / V12 Vantage', 2005, 2026, ['Essence'], '4.3L / 4.7L V8 / 4.0L V8 Twin-Turbo AMG / 5.9L V12'),
        m('DBS / DBS Superleggera', 2007, 2024, ['Essence'], '5.9L V12 / 5.2L V12 Twin-Turbo'),
        m('Rapide / Rapide S / AMR', 2010, 2020, ['Essence'], '5.9L V12'),
        m('DB11', 2016, 2023, ['Essence'], '4.0L V8 Twin-Turbo / 5.2L V12 Twin-Turbo'),
        m('DBX / DBX707', 2020, 2026, ['Essence'], '4.0L V8 Twin-Turbo 550-707 ch'),
        m('DB12', 2023, 2026, ['Essence'], '4.0L V8 Twin-Turbo 680 ch'),
        m('Valhalla / Valkyrie', 2022, 2026, ['Hybride'], '6.5L V12 / 4.0L V8 PHEV')
      ]
    },
    {
      id: 'audi', name: 'Audi', aliases: [], country: 'Allemagne', category: 'Auto', color: '#e11d48',
      wmi: ['WAU', 'WUA', 'TRU', 'WA1'], protocols: 'VAG CAN / KWP2000 / UDS / SFD (2020+)',
      models: [
        m('80 / 90 / 100 / A6 C4', 1986, 1997, ['Essence', 'Diesel'], '1.8-2.8L / 1.9-2.5 TDI'),
        m('A2 (8Z)', 1999, 2005, ['Essence', 'Diesel'], '1.4 / 1.6 FSI / 1.2-1.4 TDI'),
        m('A3 (8L / 8P / 8V / 8Y)', 1996, 2026, ['Essence', 'Diesel', 'Hybride', 'GNC'], '1.0-2.0 TFSI / 2.5T RS3 / 1.6-2.0 TDI / PHEV'),
        m('A4 (B5 / B6 / B7 / B8 / B9)', 1994, 2025, ['Essence', 'Diesel', 'Hybride'], '1.4-3.0 TFSI / 1.9-3.0 TDI / S4 / RS4'),
        m('A5 (8T / F5 / B10)', 2007, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0 TFSI / 2.0-3.0 TDI / S5 / RS5'),
        m('A6 (C5 / C6 / C7 / C8)', 1997, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-3.0 TFSI / 2.0-3.0 TDI / PHEV / RS6'),
        m('A7 Sportback (4G / 4K)', 2010, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-3.0 TFSI / 3.0 TDI / RS7'),
        m('A8 (D2 / D3 / D4 / D5)', 1994, 2026, ['Essence', 'Diesel', 'Hybride'], '3.0-4.0 TFSI / 6.0 W12 / 3.0-4.2 TDI'),
        m('TT (8N / 8J / 8S)', 1998, 2023, ['Essence', 'Diesel'], '1.8T / 2.0 TFSI / 3.2 V6 / 2.5T RS / 2.0 TDI'),
        m('Q2 (GA)', 2016, 2026, ['Essence', 'Diesel'], '1.0-2.0 TFSI / 1.6-2.0 TDI'),
        m('Q3 (8U / F3)', 2011, 2026, ['Essence', 'Diesel', 'Hybride'], '1.4-2.0 TFSI / 2.5T RS Q3 / 2.0 TDI / PHEV'),
        m('Q4 e-tron', 2021, 2026, ['Électrique'], 'Électrique 170-340 ch (MEB)'),
        m('Q5 (8R / FY / GU)', 2008, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0 TFSI / 3.0T SQ5 / 2.0-3.0 TDI / PHEV'),
        m('Q6 e-tron', 2024, 2026, ['Électrique'], 'Plateforme PPE 800V 306-517 ch'),
        m('Q7 (4L / 4M)', 2006, 2026, ['Essence', 'Diesel', 'Hybride'], '3.0 TFSI / 4.0T SQ7 / 3.0-6.0 TDI / e-tron'),
        m('Q8 / Q8 e-tron (ex e-tron)', 2018, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '3.0-4.0 TFSI / 3.0 TDI / Électrique 95-114 kWh'),
        m('R8 (42 / 4S)', 2007, 2024, ['Essence'], '4.2 V8 FSI / 5.2 V10 FSI'),
        m('e-tron GT / RS e-tron GT', 2021, 2026, ['Électrique'], 'Plateforme J1 800V 476-925 ch')
      ]
    },
    {
      id: 'bmw', name: 'BMW', aliases: [], country: 'Allemagne', category: 'Auto', color: '#0284c7',
      wmi: ['WBA', 'WBS', 'WBY', 'WBX', '4US', '5UX', '5YM', '3MW'], protocols: 'BMW D-CAN / K-Line (ADS/INPA) / ENET DoIP (Série F/G/I)',
      models: [
        m('Série 1 (E81/E87/E82/E88)', 2004, 2013, ['Essence', 'Diesel'], '116i-135i / 116d-123d (N43/N47/N54)'),
        m('Série 1 (F20/F21 / F40 / F70)', 2011, 2026, ['Essence', 'Diesel'], '116i-M140i / 116d-125d (B38/B48/B58/B47)'),
        m('Série 2 (F22/F45/F46 / G42/U06)', 2014, 2026, ['Essence', 'Diesel', 'Hybride'], '218i-M2 / Active Tourer PHEV / 218d-225d'),
        m('Série 3 (E36 / E46)', 1990, 2006, ['Essence', 'Diesel'], '316i-M3 / 318d-330d (M43/M52/M54/M47/M57)'),
        m('Série 3 (E90/E91/E92/E93)', 2005, 2013, ['Essence', 'Diesel'], '316i-335i / M3 V8 / 318d-335d (N47/N57)'),
        m('Série 3 (F30/F31 / G20/G21)', 2012, 2026, ['Essence', 'Diesel', 'Hybride'], '318i-M340i / M3 / 318d-330d / 330e PHEV'),
        m('Série 4 (F32/F36 / G22/G26)', 2013, 2026, ['Essence', 'Diesel', 'Électrique'], '420i-M4 / 420d-430d / i4 eDrive & M50'),
        m('Série 5 (E39 / E60 / E61)', 1995, 2010, ['Essence', 'Diesel'], '520i-M5 V10 / 520d-535d'),
        m('Série 5 (F10/F11 / G30 / G60)', 2010, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '520i-M5 / 520d-540d / 530e / i5 EV'),
        m('Série 6 / Série 8 (E63/F12/G15)', 2003, 2026, ['Essence', 'Diesel'], '630i-M8 / 640d / 840d'),
        m('Série 7 (E38/E65/F01/G11/G70)', 1994, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '730i-760Li / 730d-750d / 745e / i7 EV'),
        m('X1 (E84 / F48 / U11)', 2009, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '18i-28i / 16d-25d / xDrive25e / iX1'),
        m('X2 (F39 / U10)', 2018, 2026, ['Essence', 'Diesel', 'Électrique'], '18i-M35i / 18d-25d / iX2'),
        m('X3 (E83 / F25 / G01 / G45)', 2003, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '20i-M40i / 18d-35d / 30e PHEV / iX3'),
        m('X4 (F26 / G02)', 2014, 2026, ['Essence', 'Diesel'], '20i-M40i / X4 M / 20d-35d'),
        m('X5 (E53 / E70 / F15 / G05)', 1999, 2026, ['Essence', 'Diesel', 'Hybride'], '3.0i-4.4T M60i / X5 M / 30d-50d / 45e-50e PHEV'),
        m('X6 / X7 (E71/F16/G06 / G07)', 2008, 2026, ['Essence', 'Diesel'], '40i-M60i / 30d-40d'),
        m('i3 / i8 / iX / XM', 2013, 2026, ['Électrique', 'Hybride'], 'i3 EV & REx / i8 PHEV / iX xDrive40-M60 / XM')
      ]
    },
    {
      id: 'bmw-moto', name: 'BMW Moto', aliases: ['BMW Motorrad'], country: 'Allemagne', category: 'Moto', color: '#0369a1',
      wmi: ['WB1', 'WB3', 'WB4'], protocols: 'BMW ICOM-D / KWP2000 10-pin / OBD-II CAN 16-pin (Euro 4/5+)',
      models: [
        m('F 650 GS / G 650 GS', 2000, 2017, ['Essence'], 'Monocylindre / Bicylindre Rotax 652-798 cm³'),
        m('F 700 GS / F 750 GS / F 800 GS / F 850 GS / F 900 GS', 2008, 2026, ['Essence'], 'Bicylindre en ligne 798-895 cm³'),
        m('F 800 R / F 800 GT / F 900 R / F 900 XR', 2009, 2026, ['Essence'], 'Bicylindre en ligne 798-895 cm³'),
        m('R 1100 / R 1150 GS / RT / R', 1993, 2006, ['Essence'], 'Boxer Bicylindre Refroidi Air/Huile'),
        m('R 1200 GS / Adventure / RT / R / RS', 2004, 2018, ['Essence'], 'Boxer 1170 cm³ (Air/Huile & LC)'),
        m('R 1250 GS / Adventure / RT / R / RS', 2019, 2024, ['Essence'], 'Boxer ShiftCam 1254 cm³'),
        m('R 1300 GS / Adventure', 2023, 2026, ['Essence'], 'Boxer ShiftCam 1300 cm³'),
        m('R nineT / R 12 / R 18', 2014, 2026, ['Essence'], 'Boxer 1170 cm³ / Big Boxer 1802 cm³'),
        m('S 1000 RR / S 1000 R / S 1000 XR / M 1000 RR', 2009, 2026, ['Essence'], '4-cylindres en ligne 999 cm³'),
        m('K 1200 / K 1300 / K 1600 GT / GTL / B', 2005, 2026, ['Essence'], '4-cylindres / 6-cylindres 1649 cm³'),
        m('C 400 X / C 400 GT / C 600 / C 650', 2012, 2026, ['Essence'], 'Scooters 350-647 cm³'),
        m('CE 04 / CE 02 (Électrique)', 2021, 2026, ['Électrique'], 'Scooter & Moto Électriques')
      ]
    },
    {
      id: 'bentley', name: 'Bentley', aliases: [], country: 'Royaume-Uni', category: 'Auto', color: '#065f46',
      wmi: ['SCB', 'SJA'], protocols: 'VAG CAN / UDS / ODIS',
      models: [
        m('Arnage / Azure / Brooklands', 1998, 2011, ['Essence'], '6.75L V8 Bi-Turbo / 4.4L V8'),
        m('Continental GT / GTC (Gen1 / Gen2 / Gen3 / Gen4)', 2003, 2026, ['Essence', 'Hybride'], '6.0L W12 / 4.0L V8 Twin-Turbo / V8 PHEV'),
        m('Continental Flying Spur / Flying Spur', 2005, 2026, ['Essence', 'Hybride'], '6.0L W12 / 4.0L V8 / V6 & V8 PHEV'),
        m('Mulsanne', 2010, 2020, ['Essence'], '6.75L V8 Twin-Turbo'),
        m('Bentayga', 2016, 2026, ['Essence', 'Diesel', 'Hybride'], '6.0L W12 / 4.0L V8 / 4.0L V8 TDI / 3.0L V6 PHEV')
      ]
    },
    {
      id: 'buick', name: 'Buick', aliases: [], country: 'États-Unis', category: 'Auto', color: '#3b82f6',
      wmi: ['1G4', '2G4', '3G4', 'KL4', 'LRB'], protocols: 'GM VPW / GMLAN CAN (SWCAN + HSCAN)',
      models: [
        m('LeSabre / Park Avenue / Century', 1996, 2005, ['Essence'], '3.1L / 3.8L V6 3800'),
        m('LaCrosse / Allure', 2005, 2026, ['Essence', 'Hybride'], '2.4L eAssist / 3.6L V6 / 2.0T'),
        m('Lucerne', 2006, 2011, ['Essence'], '3.8L / 3.9L V6 / 4.6L V8 Northstar'),
        m('Regal / Regal GS / TourX', 2011, 2020, ['Essence'], '2.0T / 2.4L / 3.6L V6'),
        m('Verano', 2012, 2017, ['Essence'], '2.4L / 2.0T'),
        m('Enclave', 2008, 2026, ['Essence'], '3.6L V6 / 2.5T'),
        m('Encore / Encore GX', 2013, 2026, ['Essence'], '1.4T / 1.2T / 1.3T'),
        m('Envision / Envista', 2016, 2026, ['Essence'], '2.0T / 2.5L / 1.2T'),
        m('Electra E5 / Velite 6 (Chine)', 2020, 2026, ['Électrique', 'Hybride'], 'EV Ultium / PHEV')
      ]
    },
    {
      id: 'cadillac', name: 'Cadillac', aliases: [], country: 'États-Unis', category: 'Auto', color: '#d97706',
      wmi: ['1G6', '1GY', '3GY'], protocols: 'GM VPW / GMLAN CAN / CAN-FD',   // L6T = Geely, pas Cadillac
      models: [
        m('DeVille / Seville / DTS / STS', 1996, 2011, ['Essence'], '4.6L V8 Northstar / 3.6L V6'),
        m('CTS (Gen1 / Gen2 / Gen3 / CTS-V)', 2003, 2019, ['Essence'], '2.0T / 3.6L V6 / 6.2L V8 Supercharged'),
        m('SRX', 2004, 2016, ['Essence'], '3.0L / 3.6L V6 / 4.6L V8'),
        m('Escalade / ESV (Gen2 à Gen5)', 1999, 2026, ['Essence', 'Diesel', 'Électrique'], '6.0L / 6.2L V8 / 3.0L Duramax / Escalade IQ EV'),
        m('ATS / ATS-V', 2013, 2019, ['Essence'], '2.0T / 2.5L / 3.6L V6 Twin-Turbo'),
        m('XTS / CT6', 2013, 2025, ['Essence', 'Hybride'], '3.6L V6 / 3.0TT / 4.2TT Blackwing'),
        m('CT4 / CT5 (incl. Blackwing)', 2020, 2026, ['Essence'], '2.0T / 2.7T / 3.0TT / 3.6TT / 6.2L SC'),
        m('XT4 / XT5 / XT6', 2017, 2026, ['Essence'], '2.0T / 3.6L V6'),
        m('Lyriq / Optiq / Celestiq (EV)', 2023, 2026, ['Électrique'], 'Ultium EV 340-600+ ch')
      ]
    },
    {
      id: 'caterham', name: 'Caterham', aliases: [], country: 'Royaume-Uni', category: 'Auto', color: '#16a34a',
      wmi: ['SDK'], protocols: 'OBD-II CAN / Rover MEMS / MBE / Ford Sigma-Duratec',
      models: [
        m('Seven Classic / 1600 / 1.4 K-Series', 1991, 2006, ['Essence'], '1.4-1.8L Rover K-Series / Ford Crossflow'),
        m('Seven CSR / Superlight / R300 / R400 / R500', 2005, 2015, ['Essence'], '2.0-2.3L Ford Duratec / Cosworth'),
        m('Seven 160 / 165 / 170', 2013, 2026, ['Essence'], '0.66L Suzuki 3-cyl Turbo 80-85 ch'),
        m('Seven 270 / 275 / 310 / 340 / 360', 2015, 2026, ['Essence'], '1.6L Ford Sigma / 2.0L Duratec 135-180 ch'),
        m('Seven 420 / 485 / 620R / 620S', 2013, 2026, ['Essence'], '2.0L Duratec 210-310 ch'),
        m('Project V (Électrique)', 2025, 2026, ['Électrique'], '268 ch Électrique')
      ]
    },
    {
      id: 'changan', name: 'Changan', aliases: ['Deepal', 'Avatr'], country: 'Chine', category: 'Auto', color: '#1d4ed8',
      wmi: ['LS4', 'LS5', 'LS6'], protocols: 'OBD-II CAN (ISO 15765) / KWP2000 / UDS',
      models: [
        m('Benni / Alsvin (V3 / V5 / V7)', 2007, 2025, ['Essence', 'Électrique'], '1.3L / 1.4L / 1.5L BlueCore'),
        m('Eado / Eado Plus / Lamore', 2012, 2026, ['Essence', 'Hybride', 'Électrique'], '1.6L / 1.4T / 1.5T NE / iDD PHEV'),
        m('CS35 / CS35 Plus', 2012, 2026, ['Essence'], '1.6L / 1.4T BlueCore'),
        m('CS55 / CS55 Plus', 2017, 2026, ['Essence', 'Hybride'], '1.5T NE / iDD PHEV'),
        m('CS75 / CS75 Plus', 2014, 2026, ['Essence', 'Hybride'], '1.5T / 1.8T / 2.0T BlueCore'),
        m('CS85 Coupé / CS95', 2017, 2026, ['Essence'], '2.0T GDI 233 ch'),
        m('UNI-T / UNI-K / UNI-V', 2020, 2026, ['Essence', 'Hybride'], '1.5T / 2.0T / iDD PHEV'),
        m('Hunter / F70 Pickup', 2019, 2026, ['Diesel', 'Essence', 'Hybride'], '1.9T / 2.0T / 2.4T / REEV'),
        m('Deepal S07 / L07 / SL03', 2022, 2026, ['Électrique', 'Hybride'], 'EV / EREV Prolongateur d\'autonomie'),
        m('Lumin (EV)', 2022, 2026, ['Électrique'], 'Citadine Électrique 41-48 ch')
      ]
    },
    {
      id: 'changhe', name: 'Changhe', aliases: ['BAIC Changhe'], country: 'Chine', category: 'Auto', color: '#0ea5e9',
      wmi: ['LKC', 'LCH'], protocols: 'OBD-II CAN / KWP2000 (Delphi / Bosch)',
      models: [
        m('Ideal (CH7110 / Ideal II)', 2003, 2015, ['Essence'], '1.0L / 1.1L / 1.4L'),
        m('Freedom (M50 / M70 / Fuyun)', 2007, 2022, ['Essence'], '1.0L / 1.2L / 1.4L / 1.5L'),
        m('Suzuki Splash / Wagon R (Licence)', 2005, 2018, ['Essence'], '1.0L / 1.2L / 1.4L K14B'),
        m('Q25 / Q35', 2016, 2022, ['Essence'], '1.5L DOHC'),
        m('Q7', 2018, 2023, ['Essence'], '1.5T'),
        m('A6', 2017, 2022, ['Essence'], '1.5L'),
        m('Beidouxing / EV2 / EV5', 2015, 2024, ['Essence', 'Électrique'], '1.4L / EV Utilitaire')
      ]
    },
    {
      id: 'chery', name: 'Chery', aliases: ['Omoda', 'Jaecoo', 'Tiggo'], country: 'Chine', category: 'Auto', color: '#ef4444',
      wmi: ['LVV'], protocols: 'OBD-II CAN / KWP2000 / UDS Bosch-Marelli',
      models: [
        m('QQ / QQ3 / QQ6', 2003, 2020, ['Essence', 'Électrique'], '0.8L / 1.0L / 1.1L / eQ1 Ice Cream EV'),
        m('A1 / A3 / A5 / Fulwin 2 / Arrizo 3', 2006, 2019, ['Essence'], '1.3L / 1.5L / 1.6L Acteco'),
        m('Arrizo 5 / Arrizo 6 / Arrizo 8', 2016, 2026, ['Essence', 'Hybride', 'Électrique'], '1.5L / 1.5T / 1.6TGDI / PHEV / EV'),
        m('Tiggo 2 / Tiggo 3 / Tiggo 3x', 2005, 2025, ['Essence'], '1.5L / 1.6L / 2.0L Acteco'),
        m('Tiggo 4 / Tiggo 4 Pro (5x)', 2017, 2026, ['Essence', 'Hybride'], '1.5L / 1.5T / MHEV'),
        m('Tiggo 7 / Tiggo 7 Pro / Max', 2016, 2026, ['Essence', 'Hybride'], '1.5T / 1.6T / PHEV C-DM'),
        m('Tiggo 8 / Tiggo 8 Pro / Max', 2018, 2026, ['Essence', 'Hybride'], '1.5T / 1.6T / 2.0TGDI / PHEV'),
        m('Tiggo 9', 2023, 2026, ['Essence', 'Hybride'], '2.0TGDI / C-DM PHEV'),
        m('Omoda 5 / Omoda E5', 2022, 2026, ['Essence', 'Électrique'], '1.6TGDI / Électrique 61 kWh'),
        m('Jaecoo 7 / Jaecoo 8', 2023, 2026, ['Essence', 'Hybride'], '1.6TGDI / 1.5T SHS PHEV')
      ]
    },
    {
      id: 'chevrolet', name: 'Chevrolet', aliases: ['Chevy'], country: 'États-Unis / Corée', category: 'Auto', color: '#eab308',
      wmi: ['1G1', '1GC', '1GN', '2G1', '3G1', 'KL1', 'LZW'], protocols: 'GM VPW / GMLAN CAN / KWP2000 (Daewoo)',
      models: [
        m('Matiz / Spark (M200 / M300 / M400)', 2005, 2022, ['Essence', 'GPL'], '0.8L / 1.0L / 1.2L / 1.4L'),
        m('Kalos / Aveo / Sonic (T200 / T250 / T300)', 2003, 2020, ['Essence', 'Diesel', 'GPL'], '1.2-1.8L / 1.3 VCDi'),
        m('Lacetti / Nubira / Optra', 2004, 2013, ['Essence', 'Diesel'], '1.4-1.8L / 2.0 VCDi'),
        m('Cruze (J300 / J400)', 2009, 2023, ['Essence', 'Diesel'], '1.4T / 1.6-1.8L / 1.7-2.0 VCDi'),
        m('Orlando / Captiva / Trax', 2006, 2026, ['Essence', 'Diesel'], '1.2T / 1.4T / 2.4-3.2L / 2.0-2.2 VCDi'),
        m('Malibu (Gen6 à Gen9)', 1997, 2025, ['Essence', 'Hybride'], '1.5T / 2.0T / 2.4L / 3.6L V6'),
        m('Impala / Monte Carlo', 1996, 2020, ['Essence'], '3.4L / 3.6L V6 / 5.3L V8'),
        m('Camaro (Gen4 / Gen5 / Gen6)', 1993, 2024, ['Essence'], '2.0T / 3.6L V6 / 6.2L V8 LT1-LT4'),
        m('Corvette (C5 / C6 / C7 / C8)', 1997, 2026, ['Essence', 'Hybride'], '5.7L-6.2L-7.0L V8 / 5.5L V8 Z06 / E-Ray'),
        m('Equinox / Blazer / Traverse', 2005, 2026, ['Essence', 'Diesel', 'Électrique'], '1.5T / 2.0T / 3.6L V6 / Equinox & Blazer EV'),
        m('Tahoe / Suburban', 1995, 2026, ['Essence', 'Diesel'], '5.3L / 6.2L V8 / 3.0L Duramax'),
        m('Silverado / Colorado', 1999, 2026, ['Essence', 'Diesel', 'Électrique'], '2.7T / 5.3L-6.2L V8 / Duramax / EV'),
        m('Volt / Bolt EV / Bolt EUV', 2011, 2024, ['Hybride', 'Électrique'], '1.4-1.5L Voltec PHEV / Bolt 65 kWh EV')
      ]
    },
    {
      id: 'chrysler', name: 'Chrysler', aliases: [], country: 'États-Unis', category: 'Auto', color: '#475569',
      wmi: ['1C3', '2C3', '2A4', '3C3', '1C4'], protocols: 'Chrysler SCI / J1850 VPW / CAN / FCA SGW (2018+)',
      models: [
        m('Neon / Stratus / Cirrus', 1995, 2006, ['Essence'], '2.0L / 2.4L / 2.5L V6'),
        m('PT Cruiser', 2000, 2010, ['Essence', 'Diesel'], '1.6L / 2.0L / 2.4L Turbo / 2.2 CRD'),
        m('Sebring / 200', 2001, 2017, ['Essence', 'Diesel'], '2.4L / 2.7L / 3.6L V6 / 2.0 CRD'),
        m('Crossfire', 2003, 2008, ['Essence'], '3.2L V6 M112 (base Mercedes SLK)'),
        m('300M / 300C (LX / LD)', 1999, 2023, ['Essence', 'Diesel'], '2.7-3.6L V6 / 5.7-6.4L HEMI V8 / 3.0 CRD'),
        m('Voyager / Grand Voyager / Town & Country', 1996, 2016, ['Essence', 'Diesel'], '2.4L / 3.3-3.8L V6 / 2.5-2.8 CRD'),
        m('Pacifica', 2004, 2026, ['Essence', 'Hybride'], '3.6L V6 Pentastar / 3.6L PHEV'),
        m('Ypsilon / Delta (Badge UK/IE)', 2011, 2015, ['Essence', 'Diesel'], '1.2L / 1.4L / 1.3-1.6 MultiJet')
      ]
    },
    {
      id: 'citroen', name: 'Citroën', aliases: ['Citroen'], country: 'France', category: 'Auto', color: '#dc2626',
      wmi: ['VF7', 'VR7'], protocols: 'PSA CAN / KWP2000 / ISO 9141 / DiagBox / UDS',
      models: [
        m('Saxo / AX', 1991, 2003, ['Essence', 'Diesel'], '1.0-1.6 VTS / 1.5 D'),
        m('Xsara / Xsara Picasso', 1997, 2010, ['Essence', 'Diesel'], '1.4-2.0i / 1.9 D / 1.6-2.0 HDi'),
        m('C1 (I / II)', 2005, 2022, ['Essence', 'Diesel'], '1.0 VTi / 1.2 PureTech / 1.4 HDi'),
        m('C2 / C3 Pluriel', 2003, 2010, ['Essence', 'Diesel'], '1.1-1.6 VTS / 1.4-1.6 HDi'),
        m('C3 I / C3 II / C3 III / C3 IV (ë-C3)', 2002, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.1-1.6i / 1.2 PureTech / 1.4-1.6 HDi / ë-C3 113 ch'),
        m('C3 Aircross (I / II)', 2017, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2 PureTech / 1.5-1.6 BlueHDi / Hybrid 136 / EV'),
        m('C4 I / C4 II / C4 III (ë-C4) / C4 X', 2004, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2 PureTech / 1.6 THP / 1.5-2.0 HDi / ë-C4 136-156 ch'),
        m('C4 Picasso / SpaceTourer / Grand C4', 2006, 2022, ['Essence', 'Diesel'], '1.2 PureTech / 1.6 THP / 1.6-2.0 HDi'),
        m('C4 Cactus', 2014, 2020, ['Essence', 'Diesel'], '1.2 PureTech / 1.5-1.6 BlueHDi'),
        m('C5 I / II / III (X7) / C5 X', 2001, 2026, ['Essence', 'Diesel', 'Hybride'], '1.6-3.0 V6 / 1.6-3.0 HDi / PHEV 225'),
        m('C5 Aircross', 2018, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2 PureTech / 1.5-2.0 BlueHDi / Hybrid / PHEV'),
        m('C6 / C8 / C-Crosser / C4 Aircross', 2002, 2017, ['Essence', 'Diesel'], '2.2-3.0 V6 / 2.0-3.0 HDi'),
        m('C-Elysée / C-Zero', 2010, 2023, ['Essence', 'Diesel', 'Électrique'], '1.2-1.6 VTi / 1.6 HDi / EV'),
        m('Berlingo (I / II / III / ë-Berlingo)', 1996, 2026, ['Essence', 'Diesel', 'Électrique'], '1.4-1.6i / 1.2 PureTech / 1.9 D / 1.5-2.0 HDi / EV'),
        m('Jumpy / SpaceTourer / Jumper', 1994, 2026, ['Diesel', 'Électrique'], '1.5-2.2 HDi / ë-Jumpy / ë-Jumper'),
        m('Ami (Quadricycle Électrique)', 2020, 2026, ['Électrique'], 'Moteur 6 kW / 5.5 kWh')
      ]
    },
    {
      id: 'cupra', name: 'Cupra', aliases: [], country: 'Espagne', category: 'Auto', color: '#ca8a04',
      wmi: ['VSS'], protocols: 'VAG CAN / UDS / SFD / DoIP',
      models: [
        m('Cupra Ateca', 2018, 2026, ['Essence'], '2.0 TSI 300 ch 4Drive'),
        m('Cupra Leon (KL)', 2020, 2026, ['Essence', 'Hybride'], '1.5 eTSI / 2.0 TSI 245-333 ch / e-Hybrid PHEV'),
        m('Cupra Formentor', 2020, 2026, ['Essence', 'Diesel', 'Hybride'], '1.5-2.0 TSI / 2.5T VZ5 / 2.0 TDI / e-Hybrid'),
        m('Cupra Born (Électrique)', 2021, 2026, ['Électrique'], 'MEB 204-326 ch (58-77 kWh)'),
        m('Cupra Tavascan (Électrique)', 2024, 2026, ['Électrique'], 'MEB 286-340 ch (77 kWh)'),
        m('Cupra Terramar', 2024, 2026, ['Essence', 'Hybride'], '1.5 eTSI / 2.0 TSI / e-Hybrid 272 ch')
      ]
    },
    {
      id: 'ds', name: 'DS', aliases: ['DS Automobiles'], country: 'France', category: 'Auto', color: '#9333ea',
      wmi: ['VF7', 'VR1'], protocols: 'PSA / Stellantis CAN / UDS / DiagBox',
      models: [
        m('DS 3 / DS3 Cabrio', 2010, 2019, ['Essence', 'Diesel'], '1.2 PureTech / 1.6 THP / 1.6 HDi'),
        m('DS 3 (ex-Crossback / E-Tense)', 2019, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2 PureTech / 1.5 BlueHDi / Hybrid 136 / EV 156 ch'),
        m('DS 4 / DS 4 Crossback (I & II)', 2011, 2026, ['Essence', 'Diesel', 'Hybride'], '1.2-1.6 PureTech / 1.5-2.0 BlueHDi / E-Tense PHEV 225'),
        m('DS 5', 2011, 2018, ['Essence', 'Diesel', 'Hybride'], '1.6 THP / 2.0 BlueHDi / Hybrid4 Diesel'),
        m('DS 7 (ex-DS 7 Crossback)', 2018, 2026, ['Essence', 'Diesel', 'Hybride'], '1.5 BlueHDi / 1.6 PureTech / E-Tense 225-360 ch'),
        m('DS 9', 2020, 2026, ['Essence', 'Hybride'], '1.6 PureTech / E-Tense PHEV 250-360 ch'),
        m('DS N°8', 2025, 2026, ['Électrique'], 'Plateforme STLA Medium EV 230-350 ch')
      ]
    }
  ];

  global._VEH_PARTS = global._VEH_PARTS || [];
  global._VEH_PARTS.push(...CATALOG_PART_1);
})(typeof window !== 'undefined' ? window : globalThis);

(function (global) {
  const m = (name, start, end, fuels, engines, protocol) => ({
    name,
    start,
    end,
    years: end >= 2026 ? `${start}–présent` : (start === end ? `${start}` : `${start}–${end}`),
    fuels: fuels || ['Essence'],
    engines: engines || '',
    protocol: protocol || (start >= 2008 ? 'OBD-II CAN (ISO 15765)' : start >= 2001 ? 'EOBD / KWP2000 / ISO 9141' : 'OBD-I / K-Line')
  });

  const CATALOG_PART_2 = [
    {
      id: 'dacia', name: 'Dacia', aliases: [], country: 'Roumanie', category: 'Auto', color: '#0ea5e9',
      wmi: ['UU1', 'VF1'], protocols: 'Renault CAN / KWP2000 / DDTT4all / SGW (2020+)',
      models: [
        m('Solenza / SuperNova', 2000, 2005, ['Essence', 'Diesel'], '1.4 MPI / 1.9 D'),
        m('Logan I (L90 / MCV / Van / Pickup)', 2004, 2012, ['Essence', 'Diesel', 'GPL'], '1.4-1.6 MPI / 1.6 16V / 1.5 dCi'),
        m('Logan II / Logan III', 2012, 2026, ['Essence', 'Diesel', 'GPL'], '0.9-1.0 TCe / 1.2 16V / 1.5 dCi / ECO-G 100'),
        m('Sandero I / Stepway I', 2008, 2012, ['Essence', 'Diesel', 'GPL'], '1.2 16V / 1.4-1.6 MPI / 1.5 dCi'),
        m('Sandero II / Stepway II', 2012, 2020, ['Essence', 'Diesel', 'GPL'], '0.9 TCe / 1.0 SCe / 1.2 16V / 1.5 dCi'),
        m('Sandero III / Stepway III', 2020, 2026, ['Essence', 'GPL'], '1.0 SCe / 1.0 TCe 90-110 / ECO-G 100'),
        m('Duster I (HS)', 2010, 2017, ['Essence', 'Diesel', 'GPL'], '1.2 TCe / 1.6 16V / 1.5 dCi'),
        m('Duster II (HM)', 2018, 2024, ['Essence', 'Diesel', 'GPL'], '1.0 TCe / 1.3 TCe / 1.6 SCe / 1.5 Blue dCi / ECO-G'),
        m('Duster III', 2024, 2026, ['Essence', 'Hybride', 'GPL'], '1.2 TCe 48V / 1.6 Hybrid 140 / ECO-G 100'),
        m('Lodgy / Dokker', 2012, 2022, ['Essence', 'Diesel', 'GPL'], '1.2-1.3 TCe / 1.6 SCe / 1.5 dCi'),
        m('Jogger', 2022, 2026, ['Essence', 'Hybride', 'GPL'], '1.0 TCe 110 / ECO-G 100 / Hybrid 140'),
        m('Spring (Électrique)', 2021, 2026, ['Électrique'], 'Électrique 45-65 ch (26.8 kWh)'),
        m('Bigster', 2025, 2026, ['Essence', 'Hybride', 'GPL'], '1.2 TCe MHEV / 1.8 Hybrid 155')
      ]
    },
    {
      id: 'daewoo', name: 'Daewoo', aliases: ['GM Daewoo'], country: 'Corée du Sud', category: 'Auto', color: '#64748b',
      wmi: ['KLA', 'KLY'], protocols: 'ALDL 12-pin (pré-2000) / ISO 9141-2 / KWP2000',
      models: [
        m('Nexia / Espero / Cielo', 1994, 2002, ['Essence'], '1.5L / 1.8L / 2.0L SOHC-DOHC'),
        m('Tico / Damas / Labo', 1991, 2021, ['Essence', 'GPL'], '0.8L F8C'),
        m('Matiz (M100 / M150)', 1998, 2005, ['Essence'], '0.8L / 1.0L'),
        m('Lanos (T100)', 1997, 2003, ['Essence'], '1.4L / 1.5L / 1.6L 16V'),
        m('Nubira (J100 / J150 / J200)', 1997, 2005, ['Essence'], '1.6L / 1.8L / 2.0L DOHC'),
        m('Leganza (V100)', 1997, 2002, ['Essence'], '2.0L / 2.2L DOHC'),
        m('Tacuma / Rezzo (U100)', 2000, 2005, ['Essence'], '1.6L / 1.8L / 2.0L'),
        m('Kalos / Evanda / Magnus / Lacetti', 2002, 2005, ['Essence'], '1.2L / 1.4L / 1.6L / 2.0L / 2.5L L6'),
        m('Korando / Musso (Daewoo)', 1998, 2002, ['Essence', 'Diesel'], '2.3-3.2L / 2.9 TD')
      ]
    },
    {
      id: 'daihatsu', name: 'Daihatsu', aliases: [], country: 'Japon', category: 'Auto', color: '#dc2626',
      wmi: ['JD1', 'JD2', 'JDA'], protocols: 'ISO 9141-2 / KWP2000 / CAN / D-OBD',
      models: [
        m('Cuore / Domino / Mira (L201 / L501 / L701 / L251 / L276)', 1990, 2012, ['Essence'], '0.85L ED / 1.0L EJ-KR'),
        m('Move / Gran Move / Hijet', 1995, 2024, ['Essence'], '0.66L / 0.85L / 1.0L / 1.3L / 1.5L'),
        m('Charade / Applause', 1989, 2013, ['Essence', 'Diesel'], '1.0-1.6L / 1.33L Dual VVT-i'),
        m('Sirion (M100 / M300)', 1998, 2015, ['Essence'], '1.0L / 1.3L / 1.5L'),
        m('Terios (J100 / J200)', 1997, 2018, ['Essence'], '1.3L / 1.5L 4x4'),
        m('YRV / Trevis / Materia / Coo', 2000, 2013, ['Essence'], '1.0L / 1.3L / 1.3T / 1.5L'),
        m('Copen (L880 / LA400)', 2002, 2026, ['Essence'], '0.66L Turbo / 1.3L K3-VE'),
        m('Rocky / Taft / Mira e:S / Tanto', 1990, 2026, ['Essence', 'Hybride'], '0.66L Kei / 1.0T / 1.2 e-Smart Hybrid')
      ]
    },
    {
      id: 'datsun', name: 'Datsun', aliases: [], country: 'Japon', category: 'Auto', color: '#2563eb',
      wmi: ['JN1', 'MDH', 'Z8N'], protocols: 'OBD-II CAN (ISO 15765) / Nissan Consult III',
      models: [
        m('GO / GO+ (K13)', 2014, 2022, ['Essence'], '1.2L HR12DE 68-78 ch'),
        m('on-DO / mi-DO', 2014, 2020, ['Essence'], '1.6L 87-106 ch (base Lada Granta/Kalina)'),
        m('redi-GO', 2016, 2022, ['Essence'], '0.8L / 1.0L SCe'),
        m('Cross', 2018, 2020, ['Essence'], '1.2L CVT')
      ]
    },
    {
      id: 'dodge', name: 'Dodge', aliases: [], country: 'États-Unis', category: 'Auto', color: '#b91c1c',
      wmi: ['1B3', '1B7', '1D3', '1D4', '1D7', '2B3', '2C3', '2D4', '3D4'], protocols: 'J1850 VPW / CAN / FCA SGW (2018+)',
      models: [
        m('Neon / Stratus / Avenger / Dart', 1995, 2016, ['Essence'], '1.4T / 2.0L / 2.4L / 3.6L V6'),
        m('Caliber', 2006, 2012, ['Essence', 'Diesel'], '1.8-2.4L / 2.4T SRT-4 / 2.0-2.2 CRD'),
        m('Journey (JC)', 2008, 2020, ['Essence', 'Diesel'], '2.4L / 2.7-3.6L V6 / 2.0 CRD'),
        m('Nitro', 2007, 2011, ['Essence', 'Diesel'], '3.7-4.0L V6 / 2.8 CRD'),
        m('Charger (LX / LD / LB)', 2006, 2026, ['Essence', 'Électrique'], '3.5-3.6L V6 / 5.7-6.4L HEMI / 6.2L Hellcat / Daytona EV'),
        m('Challenger (LC / LA)', 2008, 2023, ['Essence'], '3.6L V6 / 5.7-6.4L HEMI / 6.2L Hellcat & Demon'),
        m('Durango (DN / HB / WD)', 1998, 2026, ['Essence'], '3.6L V6 / 4.7-5.7-6.4L HEMI / 6.2L Hellcat'),
        m('Grand Caravan / Dakota / Ram 1500 (pré-2010)', 1996, 2020, ['Essence', 'Diesel'], '3.3-3.8L V6 / 4.7-5.7L V8 / 8.3L Viper SRT-10'),
        m('Viper (SR / ZB / VX)', 1992, 2017, ['Essence'], '8.0L / 8.3L / 8.4L V10'),
        m('Hornet', 2023, 2026, ['Essence', 'Hybride'], '2.0T Hurricane / 1.3T PHEV R/T')
      ]
    },
    {
      id: 'ducati', name: 'Ducati', aliases: [], country: 'Italie', category: 'Moto', color: '#dc2626',
      wmi: ['ZDM'], protocols: 'KWP2000 Fiat 3-pin / DDA 4-pin / Euro 5 6-pin CAN',
      models: [
        m('Monster 600 / 620 / 695 / 696 / 796 / 797 / 821 / 937 / 1100 / 1200', 1993, 2026, ['Essence'], 'Bicylindre Desmodromique L2'),
        m('Multistrada 1000 / 1100 / 1200 / 1260 / 950 / V2 / V4', 2003, 2026, ['Essence'], 'Testastretta L2 / Granturismo V4 1158 cm³'),
        m('Panigale 899 / 959 / 1199 / 1299 / V2 / V4 / V4 R', 2012, 2026, ['Essence'], 'Superquadro L2 / Desmosedici Stradale V4'),
        m('Scrambler 400 / 800 / 1100', 2015, 2026, ['Essence'], 'Desmodue Air/Huile 399-1079 cm³'),
        m('Diavel / XDiavel / Diavel V4', 2011, 2026, ['Essence'], 'Testastretta 1198-1262 / V4 1158 cm³'),
        m('Hypermotard 796 / 821 / 939 / 950 / 698 Mono', 2007, 2026, ['Essence'], 'Desmodue / Testastretta / Superquadro Mono'),
        m('Streetfighter 848 / 1098 / V2 / V4', 2009, 2026, ['Essence'], 'L2 / V4 1103 cm³'),
        m('SuperSport 939 / 950 / DesertX', 2017, 2026, ['Essence'], 'Testastretta 11° 937 cm³')
      ]
    },
    {
      id: 'ferrari', name: 'Ferrari', aliases: [], country: 'Italie', category: 'Auto', color: '#dc2626',
      wmi: ['ZFF'], protocols: 'OBD-II CAN / ISO 9141 / KWP2000 / DEIS',
      models: [
        m('348 / F355 / 360 Modena', 1989, 2005, ['Essence'], '3.4L / 3.5L / 3.6L V8'),
        m('456 / 550 / 575M Maranello / 612 Scaglietti', 1992, 2011, ['Essence'], '5.5L / 5.7L V12'),
        m('F430 / 430 Scuderia', 2004, 2009, ['Essence'], '4.3L V8'),
        m('599 GTB Fiorano / GTO / FF / GTC4Lusso', 2006, 2020, ['Essence'], '6.0-6.3L V12 / 3.9L V8 Twin-Turbo'),
        m('California / California T / Portofino / Roma', 2008, 2026, ['Essence'], '4.3L V8 / 3.9L V8 Twin-Turbo'),
        m('458 Italia / Spider / Speciale', 2009, 2015, ['Essence'], '4.5L V8'),
        m('F12berlinetta / 812 Superfast / 12Cilindri', 2012, 2026, ['Essence'], '6.3L / 6.5L V12'),
        m('488 GTB / Pista / F8 Tributo', 2015, 2023, ['Essence'], '3.9L V8 Twin-Turbo'),
        m('SF90 Stradale / 296 GTB / GTS', 2019, 2026, ['Hybride'], '4.0L V8 PHEV / 3.0L V6 PHEV'),
        m('Purosangue', 2023, 2026, ['Essence'], '6.5L V12 725 ch')
      ]
    },
    {
      id: 'fiat', name: 'Fiat', aliases: ['Fiat Professional'], country: 'Italie', category: 'Auto', color: '#b91c1c',
      wmi: ['ZFA', 'ZFC', '3C3'], protocols: 'Fiat CAN / KWP2000 / MultiECUScan / SGW (2018+)',
      models: [
        m('Punto (176 / 188 / Grande Punto / Evo / 2012)', 1993, 2018, ['Essence', 'Diesel', 'GPL', 'GNC'], '0.9 TwinAir / 1.2-1.4 Fire / 1.3-1.9 JTD MultiJet'),
        m('Panda (141 / 169 / 319 / Grande Panda)', 1986, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique', 'GPL'], '0.9 TwinAir / 1.0 Hybrid / 1.1-1.2 Fire / 1.3 MultiJet / EV'),
        m('500 / 500C (312)', 2007, 2024, ['Essence', 'Diesel', 'Hybride'], '0.9 TwinAir / 1.0 Hybrid / 1.2 Fire / 1.3 MultiJet'),
        m('500e (Électrique)', 2020, 2026, ['Électrique'], 'Moteur Électrique 95-118 ch (24-42 kWh)'),
        m('500L / 500X', 2012, 2024, ['Essence', 'Diesel', 'Hybride'], '1.0-1.4 FireFly-MultiAir / 1.5 Hybrid / 1.3-2.0 MultiJet'),
        m('600 / 600e', 2023, 2026, ['Hybride', 'Électrique'], '1.2 Hybrid 100-136 / EV 156 ch'),
        m('Bravo / Brava / Stilo / Croma', 1995, 2014, ['Essence', 'Diesel'], '1.4-2.4i / 1.6-2.4 JTD MultiJet'),
        m('Tipo (356)', 2015, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0-1.4-1.6 Essence / 1.5 Hybrid / 1.3-1.6 MultiJet'),
        m('Seicento / Cinquecento / Idea / Multipla / Ulysse', 1991, 2010, ['Essence', 'Diesel', 'GNC'], '0.9-1.6i / 1.3-2.2 JTD'),
        m('Fiorino / Qubo / Doblò (223 / 263 / K9)', 2000, 2026, ['Essence', 'Diesel', 'Électrique', 'GNC'], '1.4 Fire / 1.3-2.0 MultiJet / 1.5 BlueHDi / E-Doblò'),
        m('Scudo / Talento / Ducato', 1994, 2026, ['Diesel', 'Électrique'], '1.6-3.0 MultiJet / E-Ducato'),
        m('Fullback / Freemont / Barchetta / Coupé', 1994, 2019, ['Essence', 'Diesel'], '1.8-2.0 20V Turbo / 2.0-2.4 MultiJet / 3.6 V6')
      ]
    },
    {
      id: 'fisker', name: 'Fisker', aliases: [], country: 'États-Unis / Autriche', category: 'Auto', color: '#0284c7',
      wmi: ['YH4', 'VCF'], protocols: 'OBD-II CAN / DoIP (ISO 13400) / UDS',
      models: [
        m('Karma (Hybride Série)', 2011, 2012, ['Hybride'], '2.0L Turbo Générateur + 2x Moteurs Électriques 403 ch'),
        m('Ocean (Sport / Ultra / Extreme / One)', 2023, 2024, ['Électrique'], 'Plateforme FM29 (Magna Steyr) 275-564 ch (73-113 kWh)')
      ]
    },
    {
      id: 'ford', name: 'Ford', aliases: ['Ford Europe', 'Ford USA'], country: 'États-Unis / Europe', category: 'Auto', color: '#1d4ed8',
      wmi: ['1FA', '1FB', '1FC', '1FD', '1FM', '1FT', '2FM', '3FA', 'WF0', 'NM0', 'MAJ', '6FP'], protocols: 'Ford J1850 PWM / MS-CAN + HS-CAN (FORScan) / CAN-FD',
      models: [
        m('Ka / Ka+ / StreetKa', 1996, 2020, ['Essence', 'Diesel'], '1.2-1.6 Duratec / 1.3 TDCi'),
        m('Fiesta (Mk4 / Mk5 / Mk6 / Mk7 / Mk8)', 1995, 2023, ['Essence', 'Diesel', 'Hybride'], '1.0 EcoBoost / 1.25-1.6 Zetec-Duratec / 1.4-1.6 TDCi'),
        m('Focus (Mk1 / Mk2 / Mk3 / Mk4)', 1998, 2025, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.0-2.5 EcoBoost / 1.4-2.0 Duratec / 1.5-2.0 TDCi EcoBlue'),
        m('Mondeo (Mk1 à Mk5 / Fusion USA)', 1993, 2022, ['Essence', 'Diesel', 'Hybride'], '1.5-2.0 EcoBoost / 1.8-2.2 TDCi / 2.0 Hybrid'),
        m('Puma (Coupé 1997 & SUV 2019+)', 1997, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.4-1.7 Zetec / 1.0 EcoBoost mHEV / 1.5 EcoBlue / Gen-E EV'),
        m('EcoSport / B-MAX / C-MAX / S-MAX / Galaxy', 2003, 2023, ['Essence', 'Diesel', 'Hybride'], '1.0-2.0 EcoBoost / 1.5-2.2 TDCi / 2.5 Hybrid'),
        m('Kuga / Escape (Mk1 / Mk2 / Mk3)', 2008, 2026, ['Essence', 'Diesel', 'Hybride'], '1.5-2.5 EcoBoost / 1.5-2.0 TDCi / FHEV & PHEV 225-243 ch'),
        m('Explorer / Edge / Bronco / Expedition', 1995, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '2.3-3.5 EcoBoost / 3.0 PHEV / Explorer EV (MEB)'),
        m('Mustang / Mustang Mach-E', 1994, 2026, ['Essence', 'Électrique'], '2.3 EcoBoost / 5.0 V8 Coyote / Mach-E 269-487 ch'),
        m('F-150 / F-250 / F-350 / Maverick', 1996, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '2.7-3.5 EcoBoost / 5.0 V8 / 6.7 PowerStroke / Lightning EV'),
        m('Ranger (T6 / P703)', 1998, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-3.2 TDCi EcoBlue / 3.0 V6 Diesel & Raptor / 2.3 PHEV'),
        m('Transit / Transit Connect / Custom / Courier / Tourneo', 1995, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.5-2.4 TDCi EcoBlue / PHEV / E-Transit'),
        m('Capri EV', 2024, 2026, ['Électrique'], 'MEB 170-340 ch (52-77 kWh)')
      ]
    },
    {
      id: 'gmc', name: 'GMC', aliases: [], country: 'États-Unis', category: 'Auto', color: '#dc2626',
      wmi: ['1GT', '1GK', '2GT', '3GT'], protocols: 'GM VPW / GMLAN CAN / CAN-FD',
      models: [
        m('Sonoma / Jimmy / Envoy / Safari', 1996, 2009, ['Essence'], '4.2L I6 / 4.3L V6 / 5.3L V8'),
        m('Canyon (Gen1 / Gen2 / Gen3)', 2004, 2026, ['Essence', 'Diesel'], '2.5-3.6L V6 / 2.7T / 2.8L Duramax'),
        m('Sierra 1500 / 2500HD / 3500HD', 1999, 2026, ['Essence', 'Diesel', 'Électrique'], '2.7T / 5.3-6.2L V8 / 3.0-6.6L Duramax / Sierra EV'),
        m('Yukon / Yukon XL', 1996, 2026, ['Essence', 'Diesel'], '5.3L / 6.2L V8 / 3.0L Duramax'),
        m('Acadia / Terrain', 2007, 2026, ['Essence'], '1.5T / 2.0T / 2.5T / 3.6L V6'),
        m('Savana (Van)', 1996, 2026, ['Essence', 'Diesel'], '4.3L V6 / 4.8-6.6L V8 / 2.8-6.6L Duramax'),
        m('Hummer EV Pickup / SUV', 2022, 2026, ['Électrique'], 'Ultium Tri-Moteur jusqu\'à 1 000 ch')
      ]
    },
    {
      id: 'geely', name: 'Geely', aliases: ['Geometry', 'Galaxy'], country: 'Chine', category: 'Auto', color: '#2563eb',
      wmi: ['L6T', 'LB3'], protocols: 'OBD-II CAN / KWP2000 / UDS',
      models: [
        m('CK / MK / Vision (FC)', 2005, 2021, ['Essence'], '1.3L / 1.5L / 1.8L'),
        m('Emgrand EC7 / EC8 / Emgrand 7 / 4e Gén', 2009, 2026, ['Essence', 'Hybride', 'Électrique'], '1.5L / 1.8L / 1.5T / EV'),
        m('Panda / GC2 / LC Cross', 2008, 2026, ['Essence', 'Électrique'], '1.0-1.3L / Panda Mini EV'),
        m('Coolray (Binyue) / Okavango (Haoyue)', 2018, 2026, ['Essence', 'Hybride'], '1.5T / 2.0T / PHEV'),
        m('Atlas / Boyue / Boyue L / Starray', 2016, 2026, ['Essence', 'Hybride'], '1.5T / 1.8T / 2.0T / Thor Hi-P'),
        m('Azkarra / Tugella (Xingyue) / Monjaro (Xingyue L)', 2019, 2026, ['Essence', 'Hybride'], '1.5T MHEV / 2.0T Drive-E / Hi-F'),
        m('Preface (Xingrui) / Geometry A / C / EX3 / Galaxy E5', 2019, 2026, ['Essence', 'Hybride', 'Électrique'], '2.0T / EM-i PHEV / EV 49-70 kWh')
      ]
    },
    {
      id: 'genesis', name: 'Genesis', aliases: [], country: 'Corée du Sud', category: 'Auto', color: '#64748b',
      wmi: ['KMH', 'KMT', '5NM'], protocols: 'Hyundai-Kia CAN / CAN-FD / DoIP',
      models: [
        m('G70 / G70 Shooting Brake', 2017, 2026, ['Essence', 'Diesel'], '2.0T / 2.5T / 3.3T V6 / 2.2 CRDi'),
        m('G80 / Electrified G80', 2016, 2026, ['Essence', 'Diesel', 'Électrique'], '2.5T / 3.5T V6 / 3.8-5.0L / 2.2 CRDi / EV 87.2 kWh'),
        m('G90 (EQ900 / RS4)', 2015, 2026, ['Essence', 'Hybride'], '3.5T V6 + e-Supercharger / 3.3T / 5.0 V8'),
        m('GV60 (Électrique)', 2021, 2026, ['Électrique'], 'E-GMP 800V 229-490 ch (77.4-84 kWh)'),
        m('GV70 / Electrified GV70', 2020, 2026, ['Essence', 'Diesel', 'Électrique'], '2.5T / 3.5T V6 / 2.2 CRDi / EV 490 ch'),
        m('GV80 / GV80 Coupé', 2020, 2026, ['Essence', 'Diesel'], '2.5T / 3.5T V6 / 3.0L I6 Diesel')
      ]
    },
    {
      id: 'great-wall', name: 'Great Wall', aliases: ['GWM', 'Wingle', 'Poer', 'Tank', 'Wey'], country: 'Chine', category: 'Auto', color: '#0284c7',
      wmi: ['LGW', 'LBE'], protocols: 'OBD-II CAN / KWP2000 / UDS GWM',
      models: [
        m('Safe / Deer / Sailor / Pegasus / Hover', 2001, 2012, ['Essence', 'Diesel'], '2.2-2.4L Toyota-tech / 2.8 TCi Diesel'),
        m('Florid / Coolbear / Peri / Cowry / Voleex C30 / C50', 2008, 2018, ['Essence'], '1.3L / 1.5L / 1.5T GW4G15'),
        m('Wingle 3 / Wingle 5 / Wingle 6 / Wingle 7 (Steed)', 2006, 2025, ['Essence', 'Diesel'], '2.0T GW4D20 / 2.4L / 2.8TDI'),
        m('Poer (Pao / Cannon)', 2019, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '2.0T Diesel GW4D20M / 2.0T Essence / EV'),
        m('M2 / M4 (Haval M4)', 2010, 2018, ['Essence'], '1.5L VVT'),
        m('Tank 300 / Tank 400 / Tank 500 / Tank 700', 2020, 2026, ['Essence', 'Hybride'], '2.0T / 3.0T V6 / Hi4-T PHEV'),
        m('Wey Coffee 01 / 02 / VV5 / VV6 / VV7', 2017, 2026, ['Essence', 'Hybride'], '2.0T / 1.5T PHEV DHT')
      ]
    },
    {
      id: 'hafei', name: 'Hafei', aliases: ['Harbin Hafei'], country: 'Chine', category: 'Auto', color: '#7c3aed',
      wmi: ['LHF'], protocols: 'OBD-II / KWP2000 (Bosch / Siemens / Delphi)',
      models: [
        m('Minyi (HFJ6370 / Ruiyi Pickup)', 2001, 2015, ['Essence'], '1.0L / 1.1L / 1.3L DA465Q'),
        m('Zhongyi (HFJ6371)', 1999, 2014, ['Essence'], '1.0L / 1.1L / 1.3L'),
        m('Lobo (HFJ7110 / HFJ7130)', 2002, 2014, ['Essence'], '1.0L / 1.1L / 1.3L DOHC'),
        m('Saibao III / Saibao V', 2005, 2014, ['Essence', 'Électrique'], '1.6L / 1.8L / 2.0L Mitsubishi 4G18'),
        m('Saima (HFJ7130 / Mitsubishi Dingo)', 2001, 2013, ['Essence'], '1.3L / 1.6L 4G13-4G18'),
        m('Junyi / Xiaobawang / Luzun', 2009, 2016, ['Essence'], '1.0L / 1.3L')
      ]
    },
    {
      id: 'haval', name: 'Haval / GWM', aliases: ['Haval', 'ORA', 'GWM'], country: 'Chine', category: 'Auto', color: '#06b6d4',
      wmi: ['LB6', 'LB7', 'LB8', 'LB9', 'LC8', 'LHG', 'XUU', 'AAH'], protocols: 'OBD-II CAN (ISO 15765) / KWP2000 / UDS GWM / HV BMS',
      models: [
        m('H3 (Ancien)', 2011, 2017, ['Essence', 'Diesel'], '2.0L Essence / 2.5TCI Diesel'),
        m('H5 (Ancien)', 2010, 2017, ['Essence', 'Diesel'], '2.4L Essence / 2.0T & 2.5L Diesel'),
        m('H5 (Nouveau 2023+)', 2023, 2026, ['Essence', 'Diesel'], '2.0T Essence / 2.0T Diesel'),
        m('H6 Gen1', 2011, 2019, ['Essence', 'Diesel'], '1.5T / 2.0T / 2.4L Essence / 2.0T Diesel'),
        m('H6 Gen2 / H6 Coupe', 2017, 2021, ['Essence'], '1.5T / 2.0T 7DCT'),
        m('H6 Gen3', 2021, 2026, ['Essence', 'Hybride'], '1.5T GW4G15B / 2.0T 7DCT / H6 HEV & PHEV DHT'),
        m('H6 EV (Électrique)', 2024, 2026, ['Électrique'], 'Électrique 71 kWh'),
        m('H2 / H2s / H2 Gen2 (M6)', 2014, 2025, ['Essence'], '1.5T VVT 143-150 ch'),
        m('H8 / H7 / H4', 2014, 2021, ['Essence'], '1.5T / 2.0T GW4C20 (ZF 8AT / 7DCT)'),
        m('H9 (Gen1 & Gen2)', 2015, 2026, ['Essence', 'Diesel'], '2.0T Essence / 2.0T & 2.4T Diesel'),
        m('F5 / F7 / F7x', 2018, 2024, ['Essence'], '1.5T / 2.0T 7DCT'),
        m('Jolion / Jolion Pro / Jolion HEV', 2021, 2026, ['Essence', 'Hybride'], '1.5T GW4G15B 7DCT / 1.5L DHT HEV'),
        m('Dargo / Big Dog / Dargo X PHEV', 2020, 2026, ['Essence', 'Hybride'], '1.5T / 2.0T 4WD / 1.5T PHEV Hi4'),
        m('Raptor (Menglong) PHEV', 2023, 2026, ['Hybride'], '1.5T / 2.0T + Hi4 PHEV 39 kWh'),
        m('ORA Good Cat / Funky Cat / 03', 2022, 2026, ['Électrique'], 'Électrique 171 ch (48-63 kWh)'),
        m('ORA Lightning Cat / 07', 2023, 2026, ['Électrique'], 'Électrique 204-408 ch (83 kWh)')
      ]
    },
    {
      id: 'holden', name: 'Holden', aliases: [], country: 'Australie', category: 'Auto', color: '#dc2626',
      wmi: ['6G1', '6H8', '6FP', 'KL3'], protocols: 'GM ALDL / VPW / GMLAN CAN',
      models: [
        m('Commodore (VT / VX / VY / VZ / VE / VF / ZB)', 1997, 2020, ['Essence', 'Diesel'], '3.8L / 3.6L V6 / 5.7-6.2L LS V8 / 2.0T-2.0D'),
        m('Barina / Astra / Vectra / Cruze / Malibu', 1996, 2020, ['Essence', 'Diesel'], '1.2-2.2L / 1.4-2.0T / 2.0 CDTi'),
        m('Captiva / Trax / Equinox / Acadia', 2006, 2020, ['Essence', 'Diesel'], '1.4-2.0T / 2.4-3.6L / 2.2 Diesel'),
        m('Colorado / Rodeo / Trailblazer', 2003, 2020, ['Essence', 'Diesel'], '2.8L Duramax Diesel / 3.6L V6'),
        m('Monaro / HSV GTS / Maloo', 2001, 2017, ['Essence'], '5.7-6.2L LS1/LS2/LS3/LSA V8')
      ]
    },
    {
      id: 'honda', name: 'Honda', aliases: ['Honda Moto'], country: 'Japon', category: 'Auto', color: '#ef4444',
      wmi: ['JHM', 'SHH', 'SHS', '1HG', '2HG', '5J6', 'MRH', 'NFB', 'LHG'], protocols: 'Honda 3-pin (pré-2000) / ISO 9141-2 / CAN / HDS',
      models: [
        m('Civic (EG/EK / EP/EU / FN/FK / FC/FL)', 1991, 2026, ['Essence', 'Diesel', 'Hybride'], '1.4-2.0 i-VTEC / Type R / 1.6-2.2 i-DTEC / 2.0 e:HEV'),
        m('Jazz / Fit (GD / GE / GK / GR)', 2001, 2026, ['Essence', 'Hybride'], '1.2-1.5 i-DSI-VTEC / 1.3 IMA / 1.5 e:HEV'),
        m('Accord (CG/CH / CL/CM / CU/CW / CV)', 1998, 2026, ['Essence', 'Diesel', 'Hybride'], '1.8-2.4 i-VTEC / 2.2 i-CTDi-DTEC / 2.0 Hybrid'),
        m('CR-V (RD / RE / RM / RW / RS)', 1996, 2026, ['Essence', 'Diesel', 'Hybride'], '1.5T / 2.0-2.4 i-VTEC / 1.6-2.2 i-DTEC / e:HEV & PHEV'),
        m('HR-V (GH / RU / RV)', 1999, 2026, ['Essence', 'Diesel', 'Hybride'], '1.5-1.6 i-VTEC / 1.6 i-DTEC / 1.5 e:HEV'),
        m('ZR-V / e:Ny1 / Honda e', 2020, 2026, ['Hybride', 'Électrique'], '2.0 e:HEV / EV 154-204 ch'),
        m('FR-V / Stream / Odyssey / Pilot / Ridgeline', 1999, 2026, ['Essence', 'Diesel'], '1.7-2.0i / 3.5L V6 / 2.2 i-CTDi'),
        m('S2000 / Prelude / CR-Z / Insight / NSX', 1996, 2022, ['Essence', 'Hybride'], '2.0L F20C 240 ch / IMA Hybrid'),
        m('Motos Honda (CB / CBR / Africa Twin / GoldWing / Forza / X-ADV)', 2000, 2026, ['Essence'], '4-pin Rouge Honda / 6-pin Euro 5 CAN')
      ]
    },
    {
      id: 'hummer', name: 'Hummer', aliases: [], country: 'États-Unis', category: 'Auto', color: '#78716c',
      wmi: ['5GR', '5GT', '137'], protocols: 'GM J1850 VPW / GMLAN CAN / Ultium DoIP (EV)',
      models: [
        m('H1 (AM General)', 1992, 2006, ['Diesel', 'Essence'], '6.5L Turbo Diesel / 6.6L Duramax / 5.7L V8'),
        m('H2 / H2 SUT', 2002, 2009, ['Essence'], '6.0L / 6.2L Vortec V8'),
        m('H3 / H3T', 2005, 2010, ['Essence'], '3.5L / 3.7L I5 / 5.3L Alpha V8'),
        m('GMC Hummer EV Pickup & SUV', 2022, 2026, ['Électrique'], 'Bi/Tri-Moteur Ultium 570-1000 ch')
      ]
    },
    {
      id: 'hyundai', name: 'Hyundai', aliases: ['Ioniq'], country: 'Corée du Sud', category: 'Auto', color: '#2563eb',
      wmi: ['KMH', 'KM8', 'KMF', 'NLH', 'TMA', '5NP', '5NM'], protocols: 'ISO 9141 / KWP2000 / CAN / CAN-FD / GDS-KDS',
      models: [
        m('Atos / Getz / i10 (PA / IA / AC3) / Inster', 1997, 2026, ['Essence', 'Diesel', 'Électrique', 'GPL'], '1.0-1.4i / 1.5 CRDi / Inster EV'),
        m('Accent / Pony / Lantra / Elantra', 1994, 2026, ['Essence', 'Diesel', 'Hybride'], '1.3-2.0i / 1.5-1.6 CRDi / 1.6 Hybrid'),
        m('i20 (PB / GB / BC3) / Bayon', 2008, 2026, ['Essence', 'Diesel'], '1.0 T-GDI / 1.2-1.4i / 1.1-1.6 CRDi'),
        m('i30 (FD / GD / PD) / i40 / Sonata', 1995, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0-2.0 T-GDI / 1.6-2.0 CRDi / Hybrid'),
        m('ix20 / ix35 / Matrix / Coupe / Veloster', 2001, 2022, ['Essence', 'Diesel'], '1.4-2.7 V6 / 1.5-2.0 CRDi'),
        m('Kona (OS / SX2)', 2017, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.0-1.6 T-GDI / 1.6 Hybrid / EV 39-65 kWh'),
        m('Tucson (JM / TL / NX4)', 2004, 2026, ['Essence', 'Diesel', 'Hybride'], '1.6 T-GDI / 1.6-2.0 CRDi / HEV & PHEV 230-265 ch'),
        m('Santa Fe (SM / CM / DM / TM / MX5)', 2000, 2026, ['Essence', 'Diesel', 'Hybride'], '2.4-3.5 V6 / 2.0-2.2 CRDi / HEV & PHEV'),
        m('Galloper / Terracan / Trajet / ix55 / Palisade', 1998, 2026, ['Essence', 'Diesel'], '2.5-3.0 CRDi / 3.8 V6'),
        m('Ioniq / Ioniq 5 / Ioniq 6 / Ioniq 9', 2016, 2026, ['Hybride', 'Électrique'], '1.6 Hybrid & PHEV / E-GMP 800V 58-110 kWh'),
        m('H-1 / Starex / Staria / Porter / H350', 1997, 2026, ['Diesel', 'Hybride', 'Électrique'], '2.2-2.5 CRDi / Staria 1.6 T-GDI Hybrid')
      ]
    }
  ];

  global._VEH_PARTS = global._VEH_PARTS || [];
  global._VEH_PARTS.push(...CATALOG_PART_2);
})(typeof window !== 'undefined' ? window : globalThis);

(function (global) {
  const m = (name, start, end, fuels, engines, protocol) => ({
    name,
    start,
    end,
    years: end >= 2026 ? `${start}–présent` : (start === end ? `${start}` : `${start}–${end}`),
    fuels: fuels || ['Essence'],
    engines: engines || '',
    protocol: protocol || (start >= 2008 ? 'OBD-II CAN (ISO 15765)' : start >= 2001 ? 'EOBD / KWP2000 / ISO 9141' : 'OBD-I / K-Line')
  });

  const CATALOG_PART_3 = [
    {
      id: 'infiniti', name: 'Infiniti', aliases: [], country: 'Japon', category: 'Auto', color: '#475569',
      wmi: ['JNK', 'JN1', '5N1', '5N3', 'SJK'], protocols: 'Nissan Consult III / OBD-II CAN / ISO 9141',
      models: [
        m('G35 / G37 / Q60', 2003, 2022, ['Essence'], '3.5L / 3.7L V6 VQ / 3.0T VR30DDTT'),
        m('M35 / M37 / M30d / Q70', 2006, 2019, ['Essence', 'Diesel', 'Hybride'], '3.5-3.7L V6 / 5.6L V8 / 3.0d / Hybrid'),
        m('Q30 / QX30', 2016, 2019, ['Essence', 'Diesel'], '1.6T / 2.0T / 1.5d / 2.2d (base Mercedes MFA)'),
        m('Q50', 2013, 2024, ['Essence', 'Diesel', 'Hybride'], '2.0T / 3.0T V6 / 3.5 Hybrid / 2.2d'),
        m('EX / QX50 / QX55', 2008, 2026, ['Essence', 'Diesel'], '3.5-3.7L V6 / 2.0 VC-Turbo / 3.0d'),
        m('FX35 / FX37 / FX50 / QX70', 2003, 2018, ['Essence', 'Diesel'], '3.5-3.7L V6 / 4.5-5.0L V8 / 3.0d V6'),
        m('JX35 / QX60 / QX56 / QX80', 2004, 2026, ['Essence'], '3.5L V6 / 2.0T / 5.6L V8 / 3.5TT V6')
      ]
    },
    {
      id: 'isuzu', name: 'Isuzu', aliases: [], country: 'Japon', category: 'Auto', color: '#dc2626',
      wmi: ['JA3', 'JA4', 'JAA', 'JAL', 'MP1', '4NU'], protocols: 'OBD-II CAN / KWP2000 / GMLAN / J1939 (Poids Lourds N/F)',
      models: [
        m('Trooper / Bighorn / VehiCROSS / Axiom', 1992, 2004, ['Essence', 'Diesel'], '3.2-3.5L V6 / 3.0-3.1 TD'),
        m('Rodeo / TF / Faster / Campo / Pickup', 1995, 2004, ['Essence', 'Diesel'], '2.5-3.1 D/TD / 3.2 V6'),
        m('D-Max (Gen1 / Gen2 / Gen3)', 2002, 2026, ['Diesel'], '2.5-3.0 DiTD / 1.9 RZ4E / 3.0 4JJ3-TCX'),
        m('MU-X / MU-7', 2006, 2026, ['Diesel'], '1.9L / 3.0L Turbo Diesel'),
        m('N-Series (NPR / NQR / Elf) & F-Series (FTR / FVR)', 1998, 2026, ['Diesel', 'Électrique'], '3.0-5.2L 4HK1 / 7.8L 6HK1 Diesel (CAN / J1939)')
      ]
    },
    {
      id: 'iveco', name: 'Iveco', aliases: [], country: 'Italie', category: 'Utilitaire / Poids lourd', color: '#1d4ed8',
      wmi: ['ZCF', 'ZCFC', 'WJMA', 'WJME'], protocols: 'KWP2000 38-pin (Ancien) / OBD-II CAN / SAE J1939 (Heavy Duty)',
      models: [
        m('Daily II / Daily III / Daily IV', 1996, 2011, ['Diesel', 'GNC'], '2.3 HPI-HPT / 2.8-3.0 TDI-HPI-HPT'),
        m('Daily V / Daily VI / Daily VII (eDaily)', 2011, 2026, ['Diesel', 'Électrique', 'GNC'], '2.3 F1A / 3.0 F1C Diesel / CNG / eDaily EV'),
        m('Eurocargo (ML / EL / Tector)', 1992, 2026, ['Diesel', 'GNC'], '4.5-6.7L Tector 4/6 Euro 3 à Euro 6'),
        m('Stralis / Trakker / S-Way / X-Way / T-Way', 2002, 2026, ['Diesel', 'GNL'], 'Cursor 8 / 9 / 10 / 11 / 13 / xCursor 13'),
        m('Massif / Campagnola', 2007, 2011, ['Diesel'], '3.0L HPI / HPT 146-176 ch')
      ]
    },
    {
      id: 'jac', name: 'JAC', aliases: ['JAC Motors', 'Sehol'], country: 'Chine', category: 'Auto', color: '#2563eb',
      wmi: ['LJ1'], protocols: 'OBD-II CAN / KWP2000 / SAE J1939 (Camions)',
      models: [
        m('J2 / J3 / J4 / J5 / J6 / J7', 2009, 2026, ['Essence', 'Électrique'], '1.0-1.5T / 1.8L / iEVA50 EV'),
        m('Refine S2 / S3 / S4 / S5 / S7 / JS4 / JS6 / JS8', 2013, 2026, ['Essence', 'Électrique'], '1.5T / 1.6L / 2.0T / E40X EV'),
        m('iEV4 / iEV6E / iEV7S / E10X / Y3', 2014, 2026, ['Électrique'], 'Citadines & SUV Électriques'),
        m('T6 / T8 / T8 Pro / T9 Hunter Pickup', 2015, 2026, ['Essence', 'Diesel', 'Électrique'], '2.0 CTI Diesel / 2.0T-2.4L Essence / EV'),
        m('N-Series / Sunray / Gallop Camions & Utilitaire', 2010, 2026, ['Diesel', 'Électrique'], '2.0-2.8-3.8-4.5L Cummins / HFC Diesel')
      ]
    },
    {
      id: 'jaguar', name: 'Jaguar', aliases: [], country: 'Royaume-Uni', category: 'Auto', color: '#047857',
      wmi: ['SAJ', 'SAD'], protocols: 'Ford J1850 PWM / JLR CAN / DoIP (Pathfinder)',
      models: [
        m('XJ (X300 / X308 / X350 / X351)', 1994, 2019, ['Essence', 'Diesel'], '3.0-4.2-5.0L V8 / 2.7-3.0 V6 Diesel'),
        m('XK / XKR (X100 / X150)', 1996, 2014, ['Essence'], '4.0-4.2-5.0L V8 / Supercharged'),
        m('S-Type (X200)', 1999, 2008, ['Essence', 'Diesel'], '2.5-3.0 V6 / 4.0-4.2 V8 / 2.7D V6'),
        m('X-Type (X400)', 2001, 2009, ['Essence', 'Diesel'], '2.1-3.0 V6 / 2.0-2.2D TDCi'),
        m('XF (X250 / X260)', 2008, 2024, ['Essence', 'Diesel'], '2.0T-3.0-5.0 V8 / 2.0-2.2-3.0D V6'),
        m('XE (X760)', 2015, 2024, ['Essence', 'Diesel'], '2.0T Ingenium / 3.0 V6 SC / 2.0D'),
        m('F-Type (X152)', 2013, 2024, ['Essence'], '2.0T / 3.0 V6 SC / 5.0 V8 SC'),
        m('F-Pace / E-Pace', 2016, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0T / 5.0 V8 SVR / 2.0-3.0D / PHEV P400e'),
        m('I-Pace (Électrique)', 2018, 2025, ['Électrique'], 'Dual-Motor AWD 400 ch (90 kWh)')
      ]
    },
    {
      id: 'jeep', name: 'Jeep', aliases: [], country: 'États-Unis', category: 'Auto', color: '#16a34a',
      wmi: ['1J4', '1J8', '1C4', 'ZAC', '3C4', 'VR7'], protocols: 'Chrysler SCI / J1850 VPW / CAN / FCA SGW (2018+)',
      models: [
        m('Cherokee (XJ / KJ / KK / KL)', 1991, 2023, ['Essence', 'Diesel'], '2.5-4.0L I6 / 3.2-3.7L V6 / 2.0-2.8 CRD'),
        m('Grand Cherokee (ZJ / WJ / WK / WK2 / WL)', 1993, 2026, ['Essence', 'Diesel', 'Hybride'], '4.0L I6 / 3.6-5.7-6.4L HEMI / 3.0 CRD / 4xe PHEV'),
        m('Wrangler (YJ / TJ / JK / JL) & Gladiator (JT)', 1994, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0T / 3.6-3.8-4.0L / 6.4L V8 / 2.2-2.8-3.0 CRD / 4xe PHEV'),
        m('Commander (XK)', 2006, 2010, ['Essence', 'Diesel'], '3.7L V6 / 4.7-5.7L V8 / 3.0 CRD'),
        m('Compass / Patriot (MK / MP)', 2007, 2026, ['Essence', 'Diesel', 'Hybride'], '1.3-1.5T / 2.0-2.4L / 1.6-2.2 CRD / 4xe PHEV'),
        m('Renegade (BU)', 2014, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0-1.4-1.5T / 1.6-2.0 MultiJet / 4xe PHEV'),
        m('Avenger (Électrique & Hybride)', 2023, 2026, ['Essence', 'Hybride', 'Électrique'], '1.2 Turbo / MHEV / EV 156 ch (54 kWh)')
      ]
    },
    {
      id: 'ktm', name: 'KTM', aliases: [], country: 'Autriche', category: 'Moto / Auto', color: '#f97316',
      wmi: ['VBK'], protocols: 'KTM 6-pin K-Line / CAN Euro 4-5 / XC1 Diagnostic',
      models: [
        m('Duke 125 / 200 / 250 / 390', 2011, 2026, ['Essence'], 'Monocylindre 125-398 cm³'),
        m('Duke 690 / 790 / 890 / 990 / 1290 / 1390 Super Duke', 2008, 2026, ['Essence'], 'LC4 Mono / LC8c L2 / LC8 V2'),
        m('Adventure 390 / 790 / 890 / 990 / 1090 / 1190 / 1290', 2003, 2026, ['Essence'], 'Monocylindre / Bicylindre LC8c-LC8'),
        m('RC 125 / 200 / 390 / RC8', 2008, 2026, ['Essence'], 'Sportives Mono & V2 1195 cm³'),
        m('EXC / EXC-F / SX-F (Injection Enduro)', 2008, 2026, ['Essence'], '250-500 cm³ 4T / 150-300 TPI-TBI'),
        m('690 SMC R / Enduro R / SMT', 2007, 2026, ['Essence'], 'Monocylindre LC4 690 cm³'),
        m('X-Bow / X-Bow GT-XR (Auto)', 2008, 2026, ['Essence'], '2.0 TFSI / 2.5 TFSI Audi 240-500 ch')
      ]
    },
    {
      id: 'kawasaki', name: 'Kawasaki', aliases: [], country: 'Japon', category: 'Moto', color: '#22c55e',
      wmi: ['JKA', 'JKB', 'JK1'], protocols: 'KDS 4-pin / 6-pin Euro 5 CAN (ISO 15765)',
      models: [
        m('Z650 / Z750 / Z800 / Z900 / Z1000 / Z H2', 2003, 2026, ['Essence'], 'Bicylindre 649 / 4-cyl 748-1043 / H2 Compresseur'),
        m('ER-6n / ER-6f / Versys 650 / 1000 / 1100', 2006, 2026, ['Essence'], 'Bicylindre 649 / 4-cyl 1043-1099 cm³'),
        m('Ninja 250 / 300 / 400 / 500 / 650 / ZX-4RR', 2008, 2026, ['Essence'], 'Bicylindre / 4-cyl 399 cm³'),
        m('Ninja ZX-6R / ZX-10R / ZX-14R / H2', 2000, 2026, ['Essence'], '4-cyl 599-1441 cm³ / 998 cm³ Supercharged'),
        m('Z125 / Ninja 125 / Eliminator 500 / Vulcan S', 2015, 2026, ['Essence'], 'Mono 125 / Bicylindre 451-649 cm³'),
        m('Z900RS / W800 / GTR 1400', 2007, 2026, ['Essence'], 'Bicylindre / 4-cyl'),
        m('Ninja e-1 / Z e-1 / Ninja 7 Hybrid', 2023, 2026, ['Électrique', 'Hybride'], 'EV / HEV 451 cm³ + Électrique')
      ]
    },
    {
      id: 'kia', name: 'Kia', aliases: [], country: 'Corée du Sud', category: 'Auto', color: '#dc2626',
      wmi: ['KNA', 'KND', 'KNE', 'KNM', 'U5Y', 'U6Y', '5XY', '3KP'], protocols: 'ISO 9141 / KWP2000 / CAN / CAN-FD / GDS-KDS',
      models: [
        m('Picanto (SA / TA / JA)', 2004, 2026, ['Essence', 'GPL'], '1.0-1.2L / 1.0 T-GDI'),
        m('Rio (DC / JB / UB / YB)', 2000, 2024, ['Essence', 'Diesel'], '1.0 T-GDI / 1.2-1.6L / 1.1-1.5 CRDi'),
        m('Ceed / ProCeed / XCeed (ED / JD / CD)', 2006, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0-1.6 T-GDI / 1.6 CRDi / PHEV'),
        m('Cerato / Forte / Optima / K5 / Stinger', 2004, 2026, ['Essence', 'Diesel', 'Hybride'], '1.6-3.3T V6 / 1.7 CRDi / Hybrid'),
        m('Soul / Venga / Carens / Stonic', 2002, 2026, ['Essence', 'Diesel', 'Électrique'], '1.0-1.6L / 1.6-2.0 CRDi / Soul EV'),
        m('Niro (DE / SG2)', 2016, 2026, ['Hybride', 'Électrique'], '1.6 GDI HEV & PHEV / EV 64.8 kWh'),
        m('Sportage (NB / JE / SL / QL / NQ5)', 1994, 2026, ['Essence', 'Diesel', 'Hybride'], '1.6 T-GDI / 1.6-2.0 CRDi / HEV & PHEV 230-265 ch'),
        m('Sorento (BL / XM / UM / MQ4)', 2002, 2026, ['Essence', 'Diesel', 'Hybride'], '2.2-2.5 CRDi / 1.6 T-GDI HEV & PHEV / 3.5 V6'),
        m('Carnival / Sedona / Bongo / K2500 / K2700', 1998, 2026, ['Essence', 'Diesel', 'Hybride'], '2.2-2.9 CRDi / 3.5 V6'),
        m('EV3 / EV5 / EV6 / EV9', 2021, 2026, ['Électrique'], 'E-GMP 400V-800V 170-585 ch')
      ]
    },
    {
      id: 'lada', name: 'Lada', aliases: ['AvtoVAZ'], country: 'Russie', category: 'Auto', color: '#2563eb',
      wmi: ['XTA', 'X9L'], protocols: 'GM ALDL 12-pin (pré-2002) / ISO 9141 / KWP2000 (Bosch MP7/M7.9.7) / CAN',
      models: [
        m('110 / 111 / 112 / Samara 2', 1995, 2013, ['Essence'], '1.5L / 1.6L 8V & 16V'),
        m('Niva / 4x4 / Niva Legend (2121 / 2131)', 1977, 2026, ['Essence', 'Diesel'], '1.7i Multipoint / 1.9 D PSA (Bosch MP7/ME17)'),
        m('Niva Travel (ex Chevrolet Niva)', 2002, 2026, ['Essence'], '1.7L VAZ-2123'),
        m('Kalina / Kalina II (1117-1119 / 2192)', 2004, 2018, ['Essence'], '1.4L 16V / 1.6L 8V-16V'),
        m('Priora (2170 / 2171 / 2172)', 2007, 2018, ['Essence'], '1.6L 8V-16V / 1.8L'),
        m('Granta (2190 / 2191 / Cross)', 2011, 2026, ['Essence'], '1.6L 87-106 ch'),
        m('Largus', 2012, 2026, ['Essence', 'Électrique'], '1.6L K7M-K4M / VAZ-21129 / e-Largus'),
        m('Vesta / Vesta SW Cross / Aura', 2015, 2026, ['Essence', 'GNC'], '1.6L / 1.8L / 1.6 H4M'),
        m('XRAY / XRAY Cross', 2015, 2022, ['Essence'], '1.6L / 1.8L')
      ]
    },
    {
      id: 'lamborghini', name: 'Lamborghini', aliases: [], country: 'Italie', category: 'Auto', color: '#eab308',
      wmi: ['ZHW'], protocols: 'VAG CAN / KWP2000 / UDS / ODIS',
      models: [
        m('Diablo / Murciélago', 1996, 2010, ['Essence'], '5.7-6.5L V12'),
        m('Gallardo', 2003, 2013, ['Essence'], '5.0L / 5.2L V10'),
        m('Aventador (LP700 / SV / S / SVJ)', 2011, 2022, ['Essence'], '6.5L V12'),
        m('Huracán (LP610 / Performante / EVO / STO / Tecnica)', 2014, 2024, ['Essence'], '5.2L V10'),
        m('Urus / Urus Performante / Urus SE', 2018, 2026, ['Essence', 'Hybride'], '4.0L V8 Twin-Turbo / V8 PHEV 800 ch'),
        m('Revuelto / Temerario', 2023, 2026, ['Hybride'], '6.5L V12 PHEV 1015 ch / 4.0L V8 PHEV 920 ch')
      ]
    },
    {
      id: 'lancia', name: 'Lancia', aliases: [], country: 'Italie', category: 'Auto', color: '#1d4ed8',
      wmi: ['ZLA'], protocols: 'Fiat CAN / KWP2000 / ISO 9141 / MultiECUScan',
      models: [
        m('Y / Ypsilon (840 / 843 / 312 / L21)', 1995, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique', 'GPL'], '0.9 TwinAir / 1.2-1.4 Fire / 1.3 MultiJet / 1.2 Hybrid / EV'),
        m('Delta (836 / 844)', 1993, 2014, ['Essence', 'Diesel'], '1.4 T-Jet / 1.8 Di Turbo / 1.6-2.0 MultiJet'),
        m('Lybra / Kappa / Thesis', 1994, 2009, ['Essence', 'Diesel'], '1.6-3.0 V6 / 1.9-2.4 JTD'),
        m('Musa / Phedra', 2002, 2012, ['Essence', 'Diesel'], '1.4 Fire / 1.3-2.2 JTD MultiJet'),
        m('Thema / Flavia / Voyager (Base Chrysler)', 2011, 2015, ['Essence', 'Diesel'], '3.6 V6 / 2.8-3.0 CRD')
      ]
    },
    {
      id: 'land-rover', name: 'Land Rover', aliases: ['Range Rover'], country: 'Royaume-Uni', category: 'Auto', color: '#15803d',
      wmi: ['SAL'], protocols: 'ISO 9141 / BMW D-Bus / Ford CAN / JLR DoIP (Pathfinder)',
      models: [
        m('Defender (90 / 110 / 130 & L663)', 1998, 2026, ['Essence', 'Diesel', 'Hybride'], '2.5 Td5 / 2.2-2.4 Puma / 2.0-3.0 Ingenium / P400e / V8'),
        m('Freelander (1 & 2 / L314 / L359)', 1997, 2014, ['Essence', 'Diesel'], '1.8-2.5 V6 / 2.0 Td4 (BMW M47) / 2.2 TD4'),
        m('Discovery (1 / 2 / 3 / 4 / 5)', 1994, 2026, ['Essence', 'Diesel'], '2.5 Td5 / 2.7-3.0 TDV6 / 2.0-3.0 Ingenium / V8'),
        m('Discovery Sport (L550)', 2015, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-2.2D / 1.5-2.0T / P300e PHEV'),
        m('Range Rover (P38 / L322 / L405 / L460)', 1994, 2026, ['Essence', 'Diesel', 'Hybride'], '4.0-5.0 V8 / 3.0-4.4 TDV6-TDV8 / P440e-P550e PHEV'),
        m('Range Rover Sport (L320 / L494 / L461)', 2005, 2026, ['Essence', 'Diesel', 'Hybride'], '2.7-3.0-4.4 Diesel / 3.0-5.0 V8 / P460e PHEV'),
        m('Range Rover Evoque (L538 / L551)', 2011, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-2.2D / 2.0T / P300e PHEV'),
        m('Range Rover Velar (L560)', 2017, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-3.0D / 2.0-5.0 V8 / P400e PHEV')
      ]
    },
    {
      id: 'lexus', name: 'Lexus', aliases: [], country: 'Japon', category: 'Auto', color: '#475569',
      wmi: ['JT6', 'JT8', 'JTH', 'JTJ', '2T2', '58A'], protocols: 'Toyota ISO 9141 / CAN / Techstream / HV ECU',
      models: [
        m('IS (XE10 / XE20 / XE30)', 1999, 2026, ['Essence', 'Diesel', 'Hybride'], 'IS200-IS350 / IS500 V8 / IS220d / IS300h'),
        m('ES (XV20 à XZ10)', 1996, 2026, ['Essence', 'Hybride'], '3.0-3.5L V6 / ES300h'),
        m('GS (S160 / S190 / L10)', 1997, 2020, ['Essence', 'Hybride'], 'GS300-460 V8 / GS450h / GS F'),
        m('LS (XF20 / XF30 / XF40 / XF50)', 1995, 2026, ['Essence', 'Hybride'], '4.0-4.6L V8 / LS600h / LS500h'),
        m('CT 200h', 2011, 2022, ['Hybride'], '1.8L Hybrid 136 ch'),
        m('UX (200 / 250h / 300h / 300e)', 2018, 2026, ['Essence', 'Hybride', 'Électrique'], '2.0L Hybrid 184-199 ch / EV 54-72 kWh'),
        m('NX (AZ10 / AZ20)', 2014, 2026, ['Essence', 'Hybride'], 'NX200t / NX300h / NX350h / NX450h+ PHEV'),
        m('RX (XU10 / XU30 / AL10 / AL20 / ALA10)', 1998, 2026, ['Essence', 'Hybride'], 'RX300-350 / RX400h / RX450h+ / RX500h'),
        m('GX / LX / TX / LBX / RZ (EV)', 1996, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '4.7-5.7L V8 / 3.4TT V6 / LBX 1.5h / RZ 450e EV'),
        m('SC / RC / LC / LFA', 1995, 2026, ['Essence', 'Hybride'], '4.3L-5.0L V8 / LC500h / 4.8L V10 LFA')
      ]
    },
    {
      id: 'lifan', name: 'Lifan', aliases: [], country: 'Chine', category: 'Auto / Moto', color: '#2563eb',
      wmi: ['LFV', 'LLV', 'LFL'], protocols: 'OBD-II CAN / KWP2000 (Bosch / Delphi)',
      models: [
        m('320 / 330 (Smily)', 2009, 2018, ['Essence'], '1.3L LF479Q3'),
        m('520 / 530 (Breez)', 2006, 2018, ['Essence'], '1.3L / 1.5L / 1.6L Tritec'),
        m('620 / 630 / 650 (Solano)', 2009, 2022, ['Essence', 'Électrique'], '1.5L / 1.6L / 1.8L / 650 EV'),
        m('720 / 820 (Cebrium / Murman)', 2012, 2020, ['Essence'], '1.8L / 2.4L / 2.0T'),
        m('X50 / X60 / X70 / X80', 2011, 2021, ['Essence'], '1.5L / 1.8L / 2.0L / 2.0T'),
        m('Myway / M7', 2016, 2021, ['Essence'], '1.5L / 1.8L 7 places'),
        m('Motos Lifan (KP / KPR / KPT / V16 / LF)', 2010, 2026, ['Essence'], '125-400 cm³ EFI Delphi')
      ]
    },
    {
      id: 'ligier', name: 'Ligier', aliases: ['Microcar', 'Chatenet'], country: 'France', category: 'Quad / Sans permis', color: '#dc2626',
      wmi: ['VJR', 'VF9'], protocols: 'Lombardini / Kohler K-Line / Lombardini Diag / CAN (DCi E4-E5)',
      models: [
        m('Ambra / Nova / X-Too / X-Too Max / X-Too R / S', 1996, 2011, ['Diesel', 'Essence'], 'Lombardini 505 cm³ LDW502 Focs / Progress'),
        m('IXO / JS50 / JS50 L (Phases 1, 2, 3, Revo)', 2010, 2026, ['Diesel', 'Électrique'], 'Lombardini Progress ACT / DCI Revolution 480 cm³ / EV'),
        m('JS60 (SUV Sans Permis)', 2020, 2026, ['Diesel'], 'Lombardini Progress / DCI 492 cm³'),
        m('Myli (Électrique & Diesel)', 2023, 2026, ['Électrique', 'Diesel'], 'Électrique 4-12 kWh / Revo D+ Euro 5'),
        m('JS50 Phase 4 (2025+)', 2024, 2026, ['Diesel', 'Électrique'], 'REVO D+ / Électrique'),
        m('Pulse 3 / Pulse 4 (Utilitaires EV)', 2015, 2026, ['Électrique'], 'Électrique Postal / Urbain')
      ]
    },
    {
      id: 'lincoln', name: 'Lincoln', aliases: [], country: 'États-Unis', category: 'Auto', color: '#475569',
      wmi: ['1LN', '2LM', '3LN', '5LM', '1L1'], protocols: 'Ford J1850 PWM / MS-CAN + HS-CAN (FORScan)',
      models: [
        m('Town Car / Continental (1995-2002 & 2017-2020)', 1995, 2020, ['Essence'], '4.6L V8 / 2.7T-3.0T EcoBoost V6'),
        m('LS / Zephyr / MKZ', 2000, 2020, ['Essence', 'Hybride'], '2.0T / 3.0T / 3.5-3.7L V6 / 2.0 Hybrid'),
        m('MKS / MKT / MKX / Nautilus', 2007, 2026, ['Essence', 'Hybride'], '2.0T / 2.7T / 3.5T / 3.7L V6 / Hybrid'),
        m('MKC / Corsair', 2015, 2026, ['Essence', 'Hybride'], '2.0T / 2.3T / 2.5L PHEV Grand Touring'),
        m('Aviator / Blackwood / Mark LT', 2002, 2026, ['Essence', 'Hybride'], '3.0T V6 / 3.0T PHEV 494 ch / 5.4L V8'),
        m('Navigator (Gen1 à Gen5)', 1998, 2026, ['Essence'], '5.4L V8 / 3.5L EcoBoost V6 Twin-Turbo')
      ]
    },
    {
      id: 'lotus', name: 'Lotus', aliases: [], country: 'Royaume-Uni', category: 'Auto', color: '#eab308',
      wmi: ['SCC'], protocols: 'Rover MEMS / Lotus TechCentre / Toyota CAN / Geely DoIP',
      models: [
        m('Elise (S1 / S2 / S3)', 1996, 2021, ['Essence'], '1.8L Rover K-Series / 1.6-1.8L Toyota 2ZZ-GE & 2ZR-FE SC'),
        m('Exige (S1 / S2 / S3 V6)', 2000, 2021, ['Essence'], '1.8L SC / 3.5L V6 Supercharged'),
        m('Esprit V8 / Europa S / 2-Eleven / 3-Eleven', 1996, 2018, ['Essence'], '3.5L V8 TT / 2.0T / 3.5L V6 SC'),
        m('Evora (400 / GT410 / GT430)', 2009, 2021, ['Essence'], '3.5L V6 Toyota 2GR-FE / Supercharged'),
        m('Emira', 2022, 2026, ['Essence'], '2.0T AMG M139 / 3.5L V6 Supercharged'),
        m('Eletre / Emeya / Evija (Électrique)', 2023, 2026, ['Électrique'], '800V 603-905 ch / Evija 2000 ch')
      ]
    },
    {
      id: 'man', name: 'MAN', aliases: ['MAN Truck & Bus'], country: 'Allemagne', category: 'Utilitaire / Poids lourd', color: '#dc2626',
      wmi: ['WMA'], protocols: 'MAN-cats K-Line / SAE J1939 / OBD-II CAN (TGE)',
      models: [
        m('TGE (Utilitaire sur base VW Crafter)', 2017, 2026, ['Diesel', 'Électrique'], '2.0 TDI 102-177 ch / eTGE'),
        m('TGL / TGM (Légers & Moyens 7.5t à 26t)', 2005, 2026, ['Diesel', 'Électrique'], 'D0834 4.6L / D0836 6.9L / eTGM'),
        m('TGA (Tracteurs & Porteurs)', 2000, 2008, ['Diesel'], 'D2866 / D2066 / D2876 / D2840 V10'),
        m('TGS / TGX (TG1 / TG2 / TG3)', 2007, 2026, ['Diesel', 'Électrique'], 'D15 / D20 / D26 / D38 (9L-15.2L) / D30 / eTGX'),
        m('L2000 / M2000 / F2000', 1994, 2005, ['Diesel'], '4.6-12.8L (Connecteur rond MAN 12-pin)')
      ]
    },
    {
      id: 'mg', name: 'MG', aliases: ['MG Motor', 'Morris Garages'], country: 'Royaume-Uni / Chine', category: 'Auto', color: '#dc2626',
      wmi: ['SAR', 'LSJ'], protocols: 'Rover MEMS / CAN (ISO 15765) / SAIC VDS / UDS',
      models: [
        m('MGF / MG TF / ZR / ZS (Rover) / ZT', 1995, 2005, ['Essence', 'Diesel'], '1.4-1.8 K-Series / 2.5 KV6 / 2.0 CDT / 4.6 V8'),
        m('MG3 (Gen1 & Gen2 Hybrid+)', 2011, 2026, ['Essence', 'Hybride'], '1.5L VTi-Tech / 1.5 Hybrid+ 195 ch'),
        m('MG5 / MG6 / MG7 / GT', 2011, 2026, ['Essence', 'Électrique'], '1.5T / 1.8T / MG5 Electric 50-61 kWh'),
        m('MG ZS / ZS EV / ZS Hybrid+', 2017, 2026, ['Essence', 'Hybride', 'Électrique'], '1.0T / 1.5L / Hybrid+ / EV 51-72 kWh'),
        m('MG HS / EHS (PHEV)', 2018, 2026, ['Essence', 'Hybride'], '1.5T GDI / PHEV 258-307 ch'),
        m('MG4 Electric / Marvel R / Cyberster', 2021, 2026, ['Électrique'], 'MSP 170-544 ch (51-77 kWh)'),
        m('MG RX5 / RX8 / One / Whale', 2017, 2026, ['Essence'], '1.5T / 2.0T')
      ]
    },
    {
      id: 'mahindra', name: 'Mahindra', aliases: [], country: 'Inde', category: 'Auto', color: '#dc2626',
      wmi: ['MA1'], protocols: 'OBD-II CAN / KWP2000 (Bosch EDC16/EDC17)',
      models: [
        m('Bolero / Marshal / Armada', 2000, 2026, ['Diesel'], '2.5L DI / 1.5L mHawk75'),
        m('Scorpio / Scorpio-N / Pik-Up (Goa)', 2002, 2026, ['Essence', 'Diesel'], '2.2L mHawk / 2.0T mStallion / 2.6 CRDe'),
        m('XUV500 / XUV300 / XUV 3XO / XUV700', 2011, 2026, ['Essence', 'Diesel'], '1.2T-1.5T-2.0T / 1.5-2.2 mHawk'),
        m('Thar / Thar Roxx', 2010, 2026, ['Essence', 'Diesel'], '1.5-2.2L Diesel / 2.0T Essence'),
        m('KUV100 / Quanto / NuvoSport / Marazzo', 2012, 2024, ['Essence', 'Diesel'], '1.2L mFalcon / 1.5L Diesel'),
        m('XUV400 / BE 6 / XEV 9e (Électriques)', 2023, 2026, ['Électrique'], 'INGLO EV 59-79 kWh')
      ]
    }
  ];

  global._VEH_PARTS = global._VEH_PARTS || [];
  global._VEH_PARTS.push(...CATALOG_PART_3);
})(typeof window !== 'undefined' ? window : globalThis);

(function (global) {
  const m = (name, start, end, fuels, engines, protocol) => ({
    name,
    start,
    end,
    years: end >= 2026 ? `${start}–présent` : (start === end ? `${start}` : `${start}–${end}`),
    fuels: fuels || ['Essence'],
    engines: engines || '',
    protocol: protocol || (start >= 2008 ? 'OBD-II CAN (ISO 15765)' : start >= 2001 ? 'EOBD / KWP2000 / ISO 9141' : 'OBD-I / K-Line')
  });

  const CATALOG_PART_4 = [
    {
      id: 'maserati', name: 'Maserati', aliases: [], country: 'Italie', category: 'Auto', color: '#1d4ed8',
      wmi: ['ZAM'], protocols: 'Ferrari/Maserati CAN / FCA SGW (2018+) / UDS',
      models: [
        m('3200 GT / Coupé / Spyder (4200)', 1998, 2007, ['Essence'], '3.2L V8 Bi-Turbo / 4.2L V8 Ferrari'),
        m('Quattroporte V & VI (M139 / M156)', 2003, 2024, ['Essence', 'Diesel'], '4.2-4.7L V8 / 3.0-3.8L V6-V8 TT / 3.0D V6'),
        m('GranTurismo / GranCabrio (M145 & Folgore)', 2007, 2026, ['Essence', 'Électrique'], '4.2-4.7L V8 / 3.0 V6 Nettuno / Folgore EV 760 ch'),
        m('Ghibli (M157)', 2013, 2024, ['Essence', 'Diesel', 'Hybride'], '2.0 MHEV / 3.0 V6 TT / 3.8 V8 Trofeo / 3.0D V6'),
        m('Levante (M161)', 2016, 2024, ['Essence', 'Diesel', 'Hybride'], '2.0 MHEV / 3.0 V6 TT / 3.8 V8 / 3.0D V6'),
        m('MC20 / MC20 Cielo / GT2 Stradale', 2021, 2026, ['Essence'], '3.0L V6 Nettuno 630-640 ch'),
        m('Grecale / Grecale Folgore', 2022, 2026, ['Essence', 'Hybride', 'Électrique'], '2.0T MHEV / 3.0 V6 Nettuno / Folgore EV 550 ch')
      ]
    },
    {
      id: 'mazda', name: 'Mazda', aliases: [], country: 'Japon', category: 'Auto', color: '#0284c7',
      wmi: ['JM1', 'JMZ', 'JM6', 'JM7', '1YV', '3MZ', '4F2', 'MM8'], protocols: 'Ford J1850 PWM / MS-CAN + HS-CAN / Mazda IDS / FORScan',
      models: [
        m('121 / Demio / Mazda2 (DY / DE / DJ)', 1996, 2026, ['Essence', 'Diesel', 'Hybride'], '1.25-1.5L Skyactiv-G / 1.4-1.5D / 1.5 Hybrid'),
        m('323 / Mazda3 (BK / BL / BM / BN / BP)', 1994, 2026, ['Essence', 'Diesel', 'Hybride'], '1.5-2.5L Skyactiv-G & X / 2.3T MPS / 1.5-2.2D'),
        m('626 / Mazda6 (GG / GY / GH / GJ / GL) & 6e', 1992, 2026, ['Essence', 'Diesel', 'Électrique'], '1.8-2.5L Skyactiv-G / 2.0-2.2 Skyactiv-D / 6e EV'),
        m('MX-5 / Miata (NA / NB / NC / ND)', 1989, 2026, ['Essence'], '1.5L / 1.6L / 1.8L / 2.0L Skyactiv-G'),
        m('RX-7 (FD3S) / RX-8 (SE3P)', 1992, 2012, ['Essence'], '1.3L Rotatif 13B-REW / Renesis 13B-MSP'),
        m('Premacy / Mazda5 / MPV / Tribute', 1999, 2015, ['Essence', 'Diesel'], '1.8-2.3L / 3.0L V6 / 2.0 MZR-CD'),
        m('CX-3 / CX-30', 2015, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0 Skyactiv-G / e-Skyactiv X / 1.5-1.8D'),
        m('CX-5 / CX-7 / CX-9 / CX-50', 2006, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-2.5T Skyactiv-G / 2.2 Skyactiv-D'),
        m('CX-60 / CX-70 / CX-80 / CX-90', 2022, 2026, ['Essence', 'Diesel', 'Hybride'], '3.3L I6 Diesel & Essence / 2.5L e-Skyactiv PHEV 327 ch'),
        m('MX-30 (EV & e-Skyactiv R-EV)', 2020, 2026, ['Électrique', 'Hybride'], 'EV 145 ch (35.5 kWh) / Rotatif R-EV PHEV'),
        m('B-Series / BT-50 Pickup', 1998, 2026, ['Diesel', 'Essence'], '2.2-2.5-3.0-3.2L Diesel')
      ]
    },
    {
      id: 'mclaren', name: 'McLaren', aliases: ['McLaren Automotive'], country: 'Royaume-Uni', category: 'Auto', color: '#f97316',
      wmi: ['SBM'], protocols: 'OBD-II CAN (ISO 15765) / UDS / MDS',
      models: [
        m('12C (MP4-12C) / 650S / 675LT', 2011, 2017, ['Essence'], '3.8L V8 Twin-Turbo M838T'),
        m('540C / 570S / 570GT / 600LT / 620R', 2015, 2021, ['Essence'], '3.8L V8 Twin-Turbo'),
        m('720S / 765LT / 750S', 2017, 2026, ['Essence'], '4.0L V8 Twin-Turbo M840T'),
        m('GT / GTS', 2019, 2026, ['Essence'], '4.0L V8 Twin-Turbo 620-635 ch'),
        m('Artura (Hybride)', 2022, 2026, ['Hybride'], '3.0L V6 Twin-Turbo PHEV 680-700 ch'),
        m('P1 / Senna / Speedtail / Elva / W1', 2013, 2026, ['Essence', 'Hybride'], '3.8-4.0L V8 TT / Hybride')
      ]
    },
    {
      id: 'mercedes-benz', name: 'Mercedes-Benz', aliases: ['Mercedes', 'Mercedes-AMG', 'EQ'], country: 'Allemagne', category: 'Auto', color: '#64748b',
      wmi: ['WDB', 'WDC', 'WDD', 'WDF', 'W1K', 'W1N', 'W1V', '4JG', '55S', 'WMX'], protocols: '38-pin K-Line (Ancien) / CAN / UDS / DoIP / XENTRY',
      models: [
        m('Classe A (W168 / W169 / W176 / W177)', 1997, 2026, ['Essence', 'Diesel', 'Hybride'], 'A140-A45 AMG / A160d-A220d / A250e PHEV'),
        m('Classe B (W245 / W246 / W247)', 2005, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], 'B160-B250 / B180d-B220d / B250e / Electric Drive'),
        m('Classe C (W202 / W203 / W204 / W205 / W206)', 1993, 2026, ['Essence', 'Diesel', 'Hybride'], 'C180-C63 AMG / C200d-C320d / C300e-C300de PHEV'),
        m('Classe E (W210 / W211 / W212 / W213 / W214)', 1995, 2026, ['Essence', 'Diesel', 'Hybride'], 'E200-E63 AMG / E200d-E400d / E300e-E300de PHEV'),
        m('Classe S (W140 / W220 / W221 / W222 / W223)', 1991, 2026, ['Essence', 'Diesel', 'Hybride'], 'S280-S65 AMG V12 / S320d-S450d / S580e PHEV'),
        m('CLA (C117 / C118) & CLS (C219 / C218 / C257)', 2004, 2026, ['Essence', 'Diesel', 'Hybride'], 'CLA180-CLA45 / CLS350d-CLS63 AMG'),
        m('CLK / SLK / SLC / SL / AMG GT', 1996, 2026, ['Essence', 'Diesel', 'Hybride'], '200K-63 AMG V8 / 4.0 V8 Bi-Turbo'),
        m('GLA / GLB / GLK / GLC (X204 / X253 / X254)', 2008, 2026, ['Essence', 'Diesel', 'Hybride'], '200-43-63 AMG / 200d-300d / 300e-300de PHEV'),
        m('ML / GLE / GL / GLS / Classe G (W463)', 1997, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '270-450d / 350-63 AMG / G580 EQ'),
        m('EQA / EQB / EQC / EQE / EQS (100% Électrique)', 2019, 2026, ['Électrique'], 'EQA250 à EQS 580 / AMG 53 (66-118 kWh)'),
        m('Vito / Viano / Classe V / Citan / Sprinter / Actros', 1995, 2026, ['Diesel', 'Électrique'], '108-119 CDI / 211-519 CDI / eVito / eSprinter / OM471')
      ]
    },
    {
      id: 'mercury', name: 'Mercury', aliases: [], country: 'États-Unis', category: 'Auto', color: '#64748b',
      wmi: ['1ME', '2ME', '3ME', '4M2'], protocols: 'Ford J1850 PWM / MS-CAN + HS-CAN',
      models: [
        m('Mystique / Cougar / Sable / Topaz', 1995, 2005, ['Essence'], '2.0L / 2.5L-3.0L V6 Duratec'),
        m('Grand Marquis / Marauder', 1995, 2011, ['Essence'], '4.6L V8 Modular'),
        m('Mountaineer / Villager / Monterey', 1997, 2010, ['Essence'], '4.0L V6 / 4.6L-5.0L V8'),
        m('Milan / Mariner / Montego', 2005, 2011, ['Essence', 'Hybride'], '2.3-2.5L I4 / 3.0L V6 / Hybrid')
      ]
    },
    {
      id: 'mini', name: 'Mini', aliases: ['MINI'], country: 'Royaume-Uni', category: 'Auto', color: '#10b981',
      wmi: ['WMW'], protocols: 'BMW D-CAN / K-Line (R50-R53) / ENET DoIP (F56/U25)',
      models: [
        m('Mini One / Cooper / Cooper S (R50 / R52 / R53)', 2001, 2008, ['Essence', 'Diesel'], '1.6L Tritec / 1.6 Compresseur / 1.4D Toyota'),
        m('Mini Hatch / Cabrio (R56 / R57 / R58 / R59)', 2006, 2015, ['Essence', 'Diesel'], '1.4-1.6 Prince VTi-THP / 1.6-2.0D (PSA/BMW)'),
        m('Mini Hatch / 5 portes / Cabrio (F55 / F56 / F57 / F66)', 2014, 2026, ['Essence', 'Diesel', 'Électrique'], '1.2-1.5T B38 / 2.0T JCW / Cooper D-SD / Cooper SE EV'),
        m('Mini Clubman (R55 / F54)', 2007, 2024, ['Essence', 'Diesel'], '1.5T-2.0T JCW / 1.6-2.0D'),
        m('Mini Countryman (R60 / F60 / U25)', 2010, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.5T-2.0T / 1.6-2.0D / Cooper SE ALL4 / Countryman EV'),
        m('Mini Paceman (R61) & Aceman (J05 EV)', 2013, 2026, ['Essence', 'Diesel', 'Électrique'], '1.6 THP / Aceman E-SE 184-218 ch')
      ]
    },
    {
      id: 'mitsubishi', name: 'Mitsubishi', aliases: [], country: 'Japon', category: 'Auto', color: '#dc2626',
      wmi: ['JMB', 'JA3', 'JA4', 'MMC', 'MMB', '4A3', '4A4'], protocols: 'MUT-II/III / ISO 9141 / KWP2000 / CAN',
      models: [
        m('Colt / Mirage / Space Star', 1995, 2026, ['Essence', 'Diesel'], '1.0-1.6L MIVEC / 1.5 DI-D'),
        m('Lancer / Lancer Evolution (IV à X)', 1996, 2017, ['Essence', 'Diesel'], '1.5-2.0L / 2.0T 4G63-4B11 / 1.8-2.0 DI-D'),
        m('Carisma / Galant / Grandis / Space Wagon', 1995, 2011, ['Essence', 'Diesel'], '1.6-2.4 GDI / 2.5 V6 / 1.9-2.0 DI-D'),
        m('ASX / RVR / Eclipse Cross', 2010, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0-1.6-2.0-1.5T / 1.8-2.2 DI-D / PHEV'),
        m('Outlander (I / II / III / IV)', 2003, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-2.4L / 3.0 V6 / 2.0-2.2 DI-D / 2.4 PHEV'),
        m('Pajero / Montero / Shogun / Pajero Sport / Pinin', 1991, 2024, ['Essence', 'Diesel'], '2.5-3.2 DI-D / 3.0-3.8 V6'),
        m('L200 / Triton (K60/70 / KA/KB / KJ/KL / LC)', 1996, 2026, ['Diesel'], '2.5 TD-DI-D / 2.4 DI-D MIVEC'),
        m('i-MiEV & Fuso Canter (Utilitaire)', 2006, 2026, ['Électrique', 'Diesel'], 'i-MiEV 16 kWh / 3.0L 4P10')
      ]
    },
    {
      id: 'morgan', name: 'Morgan', aliases: ['Morgan Motor Company'], country: 'Royaume-Uni', category: 'Auto', color: '#15803d',
      wmi: ['SA9'], protocols: 'Rover MEMS / Ford CAN / BMW CAN (CX-Generation)',
      models: [
        m('4/4 / Plus 4 / Roadster (Tradition)', 1996, 2019, ['Essence'], '1.6-2.0 Ford Zetec-Duratec-GDI / 3.0-3.7 V6'),
        m('Aero 8 / AeroMax / Aero SuperSports / Plus 8', 2001, 2019, ['Essence'], '4.4L / 4.8L V8 BMW N62'),
        m('3 Wheeler / Super 3', 2012, 2026, ['Essence'], '2.0L V-Twin S&S / 1.5L 3-cyl Ford Dragon'),
        m('Plus Four / Plus Six (Plateforme CX)', 2019, 2026, ['Essence'], '2.0T BMW B48 / 3.0L I6 Turbo BMW B58')
      ]
    },
    {
      id: 'nissan', name: 'Nissan', aliases: [], country: 'Japon', category: 'Auto', color: '#dc2626',
      wmi: ['JN1', 'JN3', 'JN6', 'JN8', 'SJN', 'VSK', '1N4', '1N6', '3N1', '5N1'], protocols: 'Consult I 14-pin / ISO 9141 / CAN / Consult III+ (SGW 2020+)',
      models: [
        m('Micra (K11 / K12 / K13 / K14)', 1992, 2023, ['Essence', 'Diesel'], '1.0-1.6i / 1.0 IG-T / 1.5 dCi K9K'),
        m('Note (E11 / E12 / E13)', 2005, 2026, ['Essence', 'Diesel', 'Hybride'], '1.2-1.6L / 1.5 dCi / e-Power'),
        m('Almera / Primera / Tiida / Pulsar', 1995, 2018, ['Essence', 'Diesel'], '1.2-2.0i / 1.5-2.2 dCi'),
        m('Juke (F15 / F16)', 2010, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0-1.6 DIG-T / 1.5 dCi / 1.6 Hybrid 143'),
        m('Qashqai (J10 / J11 / J12)', 2007, 2026, ['Essence', 'Diesel', 'Hybride'], '1.2-1.3-1.6 DIG-T / 1.5-2.0 dCi / e-Power 190'),
        m('X-Trail (T30 / T31 / T32 / T33)', 2001, 2026, ['Essence', 'Diesel', 'Hybride'], '1.3-2.5L / 1.6-2.2 dCi / e-Power e-4ORCE'),
        m('Murano / Pathfinder / Patrol / Terrano II', 1993, 2026, ['Essence', 'Diesel'], '2.5-3.0 dCi / 3.5-5.6 V6-V8'),
        m('Navara / NP300 (D22 / D40 / D23)', 1998, 2026, ['Diesel', 'Essence'], '2.3-2.5-3.0 dCi'),
        m('350Z / 370Z / Z / GT-R (R35)', 2003, 2026, ['Essence'], '3.5-3.7 V6 VQ / 3.0TT / 3.8TT VR38DETT'),
        m('Leaf (ZE0 / ZE1) & Ariya (FE0)', 2010, 2026, ['Électrique'], 'Leaf 24-62 kWh / Ariya 63-87 kWh'),
        m('NV200 / e-NV200 / Townstar / Primastar / Interstar', 2002, 2026, ['Essence', 'Diesel', 'Électrique'], '1.3 TCe / 1.5-2.3 dCi / EV')
      ]
    },
    {
      id: 'opel', name: 'Opel', aliases: ['Opel / Vauxhall'], country: 'Allemagne', category: 'Auto', color: '#eab308',
      wmi: ['W0L', 'W0V', 'VXK', 'VXE'], protocols: 'ALDL 10-pin / ISO 9141 / KWP2000 / GMLAN CAN / PSA DiagBox (2018+)',
      models: [
        m('Agila (A / B) / Karl / Adam / Rocks-e', 2000, 2026, ['Essence', 'Diesel', 'GPL', 'Électrique'], '1.0-1.4 Twinport / 1.3 CDTI / EV'),
        m('Corsa (B / C / D / E / F)', 1993, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.0-1.6T / 1.2 PureTech / 1.3-1.7 CDTI / Corsa-e 136-156'),
        m('Tigra / Meriva (A / B) / Crossland (X)', 1994, 2024, ['Essence', 'Diesel'], '1.2-1.8i / 1.3-1.7 CDTI / 1.5 BlueHDi'),
        m('Astra (F / G / H / J / K / L)', 1991, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2-2.0T / Z14XEP / 1.3-2.0 CDTI / GSe PHEV / Astra EV'),
        m('Vectra (B / C) / Signum / Insignia (A / B)', 1995, 2022, ['Essence', 'Diesel'], '1.5-2.8 V6 Turbo / 1.6-2.2 CDTI / OPC'),
        m('Zafira (A / B / C Tourer / Life)', 1999, 2026, ['Essence', 'Diesel', 'Électrique', 'GNC'], '1.4-2.0T / 1.6-2.2 CDTI / Zafira-e'),
        m('Mokka (A / X / B) / Frontera / Grandland (X)', 2012, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2-1.6T / 1.5-1.7 CDTI / PHEV / Mokka-e & Grandland EV'),
        m('Combo / Vivaro / Movano', 1994, 2026, ['Essence', 'Diesel', 'Électrique'], '1.3-2.5 CDTI / BlueHDi / e-Life')
      ]
    },
    {
      id: 'peugeot', name: 'Peugeot', aliases: ['PSA'], country: 'France', category: 'Auto', color: '#2563eb',
      wmi: ['VF3', 'VR3'], protocols: 'PSA 30-pin / KWP2000 / CAN (VAN-CAN & Full CAN) / DiagBox / UDS',
      models: [
        m('106 / 107 / 108', 1991, 2022, ['Essence', 'Diesel'], '1.0-1.6 S16 / 1.2 PureTech / 1.4-1.5 D-HDi'),
        m('205 / 206 / 206+', 1983, 2013, ['Essence', 'Diesel'], '1.1-2.0 S16-RC / 1.4-2.0 HDi / 1.9 D'),
        m('207 / 207+ / 1007', 2005, 2015, ['Essence', 'Diesel'], '1.4-1.6 VTi-THP / 1.4-1.6 HDi'),
        m('208 I / 208 II (e-208)', 2012, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.0-1.2 PureTech / 1.6 THP GTi / 1.4-1.6 HDi / e-208 136-156'),
        m('2008 I / 2008 II (e-2008)', 2013, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2 PureTech / 1.5-1.6 BlueHDi / Hybrid 136 / e-2008'),
        m('306 / 307 / 308 I / 308 II / 308 III', 1993, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2 PureTech / 1.6 THP / 1.5-2.0 HDi / PHEV / e-308'),
        m('3008 I / 3008 II / 3008 III (E-3008)', 2009, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2-1.6 PureTech / 1.5-2.0 BlueHDi / Hybrid4 300 / E-3008'),
        m('405 / 406 / 407 / 408', 1987, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.6-3.0 V6 / 1.5-2.7 HDi / PHEV / E-408'),
        m('508 I / 508 II / 607 / RCZ', 1999, 2026, ['Essence', 'Diesel', 'Hybride'], '1.6 PureTech / 1.5-3.0 HDi / Hybrid4 / PSE 360 ch'),
        m('5008 I / 5008 II / 5008 III / 806 / 807', 1994, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2-1.6 PureTech / 1.5-2.2 HDi / E-5008'),
        m('Partner / Rifter (M49 / M59 / B9 / K9)', 1996, 2026, ['Essence', 'Diesel', 'Électrique'], '1.2 PureTech / 1.9 D / 1.5-2.0 HDi / e-Rifter'),
        m('Expert / Traveller / Boxer / Bipper', 1994, 2026, ['Diesel', 'Électrique'], '1.3-2.2-3.0 HDi / BlueHDi / e-Expert / e-Boxer')
      ]
    },
    {
      id: 'piaggio', name: 'Piaggio', aliases: ['Vespa', 'Aprilia', 'Moto Guzzi', 'Gilera'], country: 'Italie', category: 'Moto / Utilitaire', color: '#0284c7',
      wmi: ['ZAP', 'ZD4', 'ZGU'], protocols: 'Fiat 3-pin Marelli / PADS / 6-pin Euro 5 CAN',
      models: [
        m('Liberty / Beverly / Medley / X7 / X8 / X9 / X10 / XEvo', 2001, 2026, ['Essence'], '125 / 250 / 300 / 350 / 400 / 500 cm³ Leader-Quasar-HPE'),
        m('MP3 (125 / 250 / 300 / 400 / 500 / 530 HPE)', 2006, 2026, ['Essence', 'Hybride'], 'Scooters 3 roues Injection / Roll Lock'),
        m('Vespa LX / GTS / Primavera / Sprint / Elettrica', 2005, 2026, ['Essence', 'Électrique'], '50 / 125 / 150 / 300 HPE / Elettrica'),
        m('Porter / Porter Maxxi / Porter NP6', 1993, 2026, ['Essence', 'Diesel', 'GPL', 'Électrique'], '1.0-1.3-1.5L / 1.2-1.4D / NP6 Bi-Fuel'),
        m('Ape 50 / Ape TM / Ape Classic', 1995, 2024, ['Essence', 'Diesel'], '50-435 cm³')
      ]
    },
    {
      id: 'pontiac', name: 'Pontiac', aliases: [], country: 'États-Unis', category: 'Auto', color: '#dc2626',
      wmi: ['1G2', '2G2', '3G2', '5Y2', '6G2'], protocols: 'GM J1850 VPW / GMLAN CAN / ISO 9141 (Vibe)',
      models: [
        m('Sunfire / Grand Am / Bonneville / Grand Prix', 1995, 2008, ['Essence'], '2.2-2.4L / 3.8L V6 Supercharged / 5.3L V8'),
        m('Firebird / Trans Am (Gen4)', 1993, 2002, ['Essence'], '3.8L V6 / 5.7L LT1-LS1 V8'),
        m('Aztek / Montana / Torrent', 2001, 2009, ['Essence'], '3.4-3.9L V6'),
        m('Vibe / G3 / G5 / G6 / G8 / Solstice', 2003, 2010, ['Essence'], '1.8L Toyota / 2.0T / 2.4-3.9L / 6.0-6.2L V8')
      ]
    },
    {
      id: 'porsche', name: 'Porsche', aliases: [], country: 'Allemagne', category: 'Auto', color: '#eab308',
      wmi: ['WP0', 'WP1'], protocols: 'ISO 9141 / KWP2000 / CAN / UDS / PIWIS DoIP',
      models: [
        m('911 (993 / 996 / 997 / 991 / 992)', 1994, 2026, ['Essence', 'Hybride'], '3.0-4.0L Flat-6 / Turbo / GT3-GT2 / T-Hybrid'),
        m('Boxster & Cayman (986 / 987 / 981 / 718)', 1996, 2026, ['Essence', 'Électrique'], '2.0-2.5T Flat-4 / 2.7-4.0L Flat-6'),
        m('Cayenne (955 / 957 / 958 / 9Y0 / E3)', 2002, 2026, ['Essence', 'Diesel', 'Hybride'], '3.0-4.8L V6-V8 / 3.0-4.2D / E-Hybrid 470-739 ch'),
        m('Panamera (970 / 971 / 976)', 2009, 2026, ['Essence', 'Diesel', 'Hybride'], '2.9-4.8L V6-V8 / 3.0-4.0D / E-Hybrid'),
        m('Macan (95B & Macan Electric)', 2014, 2026, ['Essence', 'Diesel', 'Électrique'], '2.0T-2.9-3.6T V6 / 3.0D / PPE EV 360-639 ch'),
        m('Taycan / Cross Turismo / Sport Turismo', 2019, 2026, ['Électrique'], '800V 408-1034 ch (79-105 kWh)'),
        m('Carrera GT & 918 Spyder', 2004, 2015, ['Essence', 'Hybride'], '5.7L V10 / 4.6L V8 PHEV 887 ch')
      ]
    },
    {
      id: 'proton', name: 'Proton', aliases: [], country: 'Malaisie', category: 'Auto', color: '#2563eb',
      wmi: ['PL1'], protocols: 'Mitsubishi MUT / ISO 9141 / KWP2000 / OBD-II CAN',
      models: [
        m('Wira / Satria / Putra / Perdana', 1993, 2013, ['Essence', 'Diesel'], '1.3-2.0L Mitsubishi / CamPro'),
        m('Gen-2 / Persona / Satria Neo', 2004, 2026, ['Essence'], '1.3-1.6L CamPro / IAFM / CPS / VVT'),
        m('Saga (BLM / FLX / VVT) / Iriz / Exora / Prevé / Suprima S', 2008, 2026, ['Essence'], '1.3-1.6L VVT / 1.6 CFE Turbo'),
        m('X50 / X70 / X90 / S70 / e.MAS 7', 2018, 2026, ['Essence', 'Hybride', 'Électrique'], '1.5T / 1.8T / 1.5T MHEV (base Geely) / EV')
      ]
    },
    {
      id: 'ram', name: 'RAM', aliases: ['Ram Trucks'], country: 'États-Unis', category: 'Auto', color: '#dc2626',
      wmi: ['1C6', '3C6', '3D7', 'ZF6'], protocols: 'Chrysler CAN / FCA SGW (2018+) / Cummins J1939',
      models: [
        m('Ram 1500 (DS / DT / TRX / RHO / REV)', 2010, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '3.6 Pentastar / 3.0 Hurricane / 5.7-6.2 HEMI / 3.0 EcoDiesel / EV'),
        m('Ram 2500 / 3500 / 4500 / 5500 Heavy Duty', 2010, 2026, ['Essence', 'Diesel'], '6.4L HEMI V8 / 6.7L Cummins Turbo Diesel I6'),
        m('ProMaster / ProMaster City (Base Ducato/Doblo)', 2014, 2026, ['Essence', 'Diesel', 'Électrique'], '3.6L V6 / 2.4L / 3.0L EcoDiesel / EV'),
        m('Ram 700 / 1000 / Rampage', 2014, 2026, ['Essence', 'Diesel'], '1.3-2.0T / 2.0-2.2 MultiJet')
      ]
    },
    {
      id: 'renault', name: 'Renault', aliases: [], country: 'France', category: 'Auto', color: '#eab308',
      wmi: ['VF1', 'VF6', 'VN1', '93Y'], protocols: 'XR25 12-pin / KWP2000 / CAN / DDTT4all / Renault CLIP / SGW (2020+)',
      models: [
        m('Twingo I / II / III / IV (E-Tech)', 1993, 2026, ['Essence', 'Diesel', 'Électrique'], '0.9-1.0 SCe-TCe / 1.2 16V D4F / 1.5 dCi / Z.E. EV'),
        m('Clio I / II / III / IV / V', 1990, 2026, ['Essence', 'Diesel', 'Hybride', 'GPL'], '0.9-1.3 TCe / 1.2-1.6-2.0 RS / 1.5 dCi K9K / E-Tech 145'),
        m('Symbol / Thalia (I / II / III)', 1999, 2021, ['Essence', 'Diesel'], '1.2 16V D4F / 1.4 MPI K7J / 1.6 16V K4M / 1.5 dCi K9K'),
        m('Renault 4 / Renault 5 E-Tech Electric', 2024, 2026, ['Électrique'], '95-150 ch (40-52 kWh)'),
        m('Captur I / Captur II / Symbioz', 2013, 2026, ['Essence', 'Diesel', 'Hybride', 'GPL'], '0.9-1.3 TCe / 1.5 dCi / E-Tech Full Hybrid & PHEV'),
        m('Megane I / II / III / IV / E-Tech Electric', 1995, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2-2.0 TCe / RS / 1.5-1.9 dCi / PHEV / EV 60 kWh'),
        m('Scenic I / II / III / IV / E-Tech Electric', 1996, 2026, ['Essence', 'Diesel', 'Électrique'], '1.2-1.3 TCe / 1.5-2.0 dCi / EV 60-87 kWh'),
        m('Kadjar / Koleos / Austral / Rafale / Espace (I à VI)', 1991, 2026, ['Essence', 'Diesel', 'Hybride'], '1.2-1.8 TCe / 1.5-2.2 dCi / E-Tech 200-300 ch'),
        m('Laguna I / II / III / Talisman / Latitude / Vel Satis', 1994, 2022, ['Essence', 'Diesel'], '1.6-3.5 V6 / 1.5-3.0 dCi'),
        m('ZOE (ZE20 / ZE40 / ZE50) & Fluence Z.E.', 2012, 2024, ['Électrique'], 'Q210 / R90 / R110 / R135 (22-52 kWh)'),
        m('Kangoo / Express / Trafic / Master / Trucks', 1997, 2026, ['Essence', 'Diesel', 'Électrique'], '1.3 TCe / 1.5-2.3 dCi / E-Tech EV')
      ]
    },
    {
      id: 'rover', name: 'Rover', aliases: [], country: 'Royaume-Uni', category: 'Auto', color: '#b91c1c',
      wmi: ['SAR'], protocols: 'Rover MEMS 1.6/1.9/2J/3 / ISO 9141-2 / BMW D-Bus (Rover 75)',
      models: [
        m('100 / Metro / Mini Classic (Injection)', 1991, 2000, ['Essence'], '1.1-1.4 K-Series / 1.3i'),
        m('200 / 25 / Streetwise', 1995, 2005, ['Essence', 'Diesel'], '1.1-1.8 K-Series / 2.0 TD L-Series'),
        m('400 / 45 / 600 / 800', 1993, 2005, ['Essence', 'Diesel'], '1.4-2.0 K-Series / 2.5 KV6 / 2.0-2.5 TD'),
        m('75 (Tourer & Berline)', 1999, 2005, ['Essence', 'Diesel'], '1.8-2.5 KV6 / 2.0 CDT-CDTi (BMW M47)')
      ]
    }
  ];

  global._VEH_PARTS = global._VEH_PARTS || [];
  global._VEH_PARTS.push(...CATALOG_PART_4);
})(typeof window !== 'undefined' ? window : globalThis);

(function (global) {
  const m = (name, start, end, fuels, engines, protocol) => ({
    name,
    start,
    end,
    years: end >= 2026 ? `${start}–présent` : (start === end ? `${start}` : `${start}–${end}`),
    fuels: fuels || ['Essence'],
    engines: engines || '',
    protocol: protocol || (start >= 2008 ? 'OBD-II CAN (ISO 15765)' : start >= 2001 ? 'EOBD / KWP2000 / ISO 9141' : 'OBD-I / K-Line')
  });

  const CATALOG_PART_5 = [
    {
      id: 'saab', name: 'Saab', aliases: [], country: 'Suède', category: 'Auto', color: '#1d4ed8',
      wmi: ['YS3'], protocols: 'Trionic CAN / ISO 9141 / KWP2000 / GM Tech2 CAN',
      models: [
        m('900 NG / 9-3 OG (YS3D)', 1994, 2003, ['Essence', 'Diesel'], '2.0-2.3T / 2.5 V6 / 2.2 TiD'),
        m('9-3 II (YS3F / Berline / SportHatch / X)', 2002, 2014, ['Essence', 'Diesel'], '1.8-2.0T / 2.8T V6 / 1.9 TiD-TTiD'),
        m('9-5 I (YS3E)', 1997, 2010, ['Essence', 'Diesel'], '2.0-2.3T Aero / 3.0 V6 / 1.9-2.2-3.0 TiD'),
        m('9-5 II (YS3G)', 2010, 2012, ['Essence', 'Diesel'], '1.6-2.0T / 2.8T V6 XWD / 2.0 TiD-TTiD'),
        m('9-7X / 9-2X / 9-4X', 2005, 2011, ['Essence'], '2.0-2.5T Subaru / 4.2L I6 / 5.3-6.0L V8')
      ]
    },
    {
      id: 'samsung', name: 'Samsung', aliases: ['Renault Samsung', 'RSM', 'Renault Korea'], country: 'Corée du Sud', category: 'Auto', color: '#2563eb',
      wmi: ['KNM'], protocols: 'Renault-Nissan Consult III / CAN (ISO 15765) / KWP2000',
      models: [
        m('SM3 (G10 / L38 / Z.E.)', 2002, 2020, ['Essence', 'Diesel', 'Électrique'], '1.5-1.6L / 2.0L / 1.5 dCi / EV (base Fluence)'),
        m('SM5 (KPQ / A34R / L43)', 1998, 2019, ['Essence', 'Diesel', 'GPL'], '1.5 dCi / 1.6 TCe / 2.0L / 2.5L V6 (base Latitude)'),
        m('SM7 (EX2 / L47)', 2004, 2019, ['Essence'], '2.3L / 2.5L / 3.5L V6 VQ'),
        m('SM6 (Talisman Corée)', 2016, 2026, ['Essence', 'Diesel', 'GPL'], '1.3-1.8 TCe / 2.0 LPe / 1.5 dCi'),
        m('QM3 (Captur Corée) & XM3 (Arkana)', 2013, 2026, ['Essence', 'Diesel', 'Hybride', 'GPL'], '1.3 TCe / 1.5 dCi / E-Tech Hybrid'),
        m('QM5 (Koleos I) & QM6 (Koleos II)', 2007, 2026, ['Essence', 'Diesel', 'GPL'], '2.0 dCi / 2.0-2.5 Essence / LPe')
      ]
    },
    {
      id: 'saturn', name: 'Saturn', aliases: [], country: 'États-Unis', category: 'Auto', color: '#dc2626',
      wmi: ['1G8', '5GZ', '3GS'], protocols: 'GM J1850 VPW / GMLAN CAN / ISO 9141 (Vue V6 Honda)',
      models: [
        m('S-Series (SL / SC / SW)', 1991, 2002, ['Essence'], '1.9L SOHC / DOHC'),
        m('L-Series (L100 / L200 / L300) & Ion', 2000, 2007, ['Essence'], '2.2-2.4L Ecotec / 2.0L SC Red Line / 3.0L V6'),
        m('Vue (Gen1 & Gen2)', 2002, 2010, ['Essence', 'Hybride'], '2.2-2.4L / 3.5L V6 Honda / 3.6L V6 / Green Line'),
        m('Relay / Aura / Outlook / Sky / Astra', 2005, 2010, ['Essence', 'Hybride'], '1.8L (Opel) / 2.0T / 2.4L / 3.5-3.6L V6')
      ]
    },
    {
      id: 'scion', name: 'Scion', aliases: [], country: 'États-Unis / Japon', category: 'Auto', color: '#64748b',
      wmi: ['JTL', 'JTK', 'JTD', 'JF1', '5YF'], protocols: 'Toyota ISO 9141 / KWP2000 / CAN / Techstream',
      models: [
        m('xA / xB (Gen1 & Gen2) / xD', 2004, 2015, ['Essence'], '1.5L 1NZ-FE / 1.8L 2ZR-FE / 2.4L 2AZ-FE'),
        m('tC (Gen1 & Gen2)', 2005, 2016, ['Essence'], '2.4L 2AZ-FE / 2.5L 2AR-FE'),
        m('iQ / iM / iA', 2012, 2016, ['Essence'], '1.3L 1NR-FE / 1.5L Skyactiv (Mazda2) / 1.8L'),
        m('FR-S (Base GT86/BRZ)', 2013, 2016, ['Essence'], '2.0L Boxer FA20 200 ch')
      ]
    },
    {
      id: 'seat', name: 'SEAT', aliases: ['Seat'], country: 'Espagne', category: 'Auto', color: '#dc2626',
      wmi: ['VSS'], protocols: 'VAG KWP1281 / KWP2000 / CAN / UDS / SFD (2020+)',
      models: [
        m('Arosa / Mii / Mii Electric', 1997, 2021, ['Essence', 'Diesel', 'Électrique', 'GNC'], '1.0-1.4i / 1.7 SDI / 1.4 TDI / EV 83 ch'),
        m('Ibiza (6K / 6L / 6J / KJ) & Cordoba', 1993, 2026, ['Essence', 'Diesel', 'GNC'], '1.0-1.5 TSI / 1.4-2.0i / 1.2-1.9 TDI'),
        m('Leon (1M / 1P / 5F / KL)', 1999, 2026, ['Essence', 'Diesel', 'Hybride', 'GNC'], '1.0-2.0 TSI / Cupra / 1.6-2.0 TDI / e-Hybrid PHEV'),
        m('Toledo (1L / 1M / 5P / KG) & Exeo (3R)', 1991, 2018, ['Essence', 'Diesel'], '1.2-2.0 TSI / 2.3 V5 / 1.4-2.0 TDI'),
        m('Altea / Altea XL / Alhambra (7M / 7N)', 1996, 2020, ['Essence', 'Diesel'], '1.2-2.0 TSI / 1.6-2.0 TDI'),
        m('Arona / Ateca / Tarraco', 2016, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0-1.5-2.0 TSI / 1.6-2.0 TDI / e-Hybrid PHEV')
      ]
    },
    {
      id: 'secma', name: 'Secma', aliases: [], country: 'France', category: 'Auto', color: '#2563eb',
      wmi: ['VF9'], protocols: 'Lombardini K-Line / Peugeot-Renault OBD-II CAN (PSA/Renault ECU)',
      models: [
        m('Fun Tech 340 / Fun Runner / Fun Lander / Fun Buggy', 1995, 2015, ['Essence', 'Diesel'], '340-505 cm³ Lombardini'),
        m('F16 / F16 Turbo', 2009, 2026, ['Essence'], '1.6 16V Renault K4M 105 ch / 1.6 THP Peugeot 205-225 ch'),
        m('Fun Buggy / Qpod', 2012, 2026, ['Essence'], '1.6 16V Renault K4M 105 ch'),
        m('F480 (100% Électrique)', 2020, 2026, ['Électrique'], 'Moteur Électrique 48V')
      ]
    },
    {
      id: 'skoda', name: 'Skoda', aliases: ['Škoda'], country: 'République Tchèque', category: 'Auto', color: '#16a34a',
      wmi: ['TMB', 'TMP'], protocols: 'VAG KWP1281 / KWP2000 / CAN / UDS / SFD (2020+)',
      models: [
        m('Felicia / Favorit', 1994, 2001, ['Essence', 'Diesel'], '1.3-1.6i / 1.9 D'),
        m('Fabia (6Y / 5J / NJ / PJ)', 1999, 2026, ['Essence', 'Diesel'], '1.0-1.5 TSI / 1.2-1.4-1.6-1.9 TDI'),
        m('Citigo / Citigo-e iV & Rapid / Scala', 2011, 2026, ['Essence', 'Diesel', 'Électrique', 'GNC'], '1.0-1.5 TSI / 1.6 TDI / EV 83 ch'),
        m('Octavia (1U / 1Z / 5E / NX)', 1996, 2026, ['Essence', 'Diesel', 'Hybride', 'GNC'], '1.0-2.0 TSI RS / 1.6-2.0 TDI / iV PHEV'),
        m('Superb (3U / 3T / 3V / 3Y)', 2001, 2026, ['Essence', 'Diesel', 'Hybride'], '1.5-2.0 TSI / 2.8-3.6 V6 / 1.9-2.0 TDI / iV PHEV'),
        m('Roomster / Yeti / Kamiq / Karoq / Kodiaq', 2006, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0-2.0 TSI / 1.6-2.0 TDI / Kodiaq iV PHEV'),
        m('Enyaq iV / Enyaq Coupé / Elroq (Électrique)', 2020, 2026, ['Électrique'], 'MEB 179-340 ch (52-82 kWh)')
      ]
    },
    {
      id: 'smart', name: 'Smart', aliases: ['smart'], country: 'Allemagne / Chine', category: 'Auto', color: '#f59e0b',
      wmi: ['WME', 'TCC', 'HES'], protocols: 'KWP2000 / Mercedes CAN / DAS-XENTRY / Geely DoIP (#1/#3/#5)',
      models: [
        m('City-Coupé / Fortwo (W450)', 1998, 2007, ['Essence', 'Diesel'], '0.6-0.7L Turbo Suprex / 0.8 CDi'),
        m('Roadster / Roadster Coupé (W452)', 2003, 2006, ['Essence'], '0.7L Turbo 61-101 ch Brabus'),
        m('Forfour (W454)', 2004, 2006, ['Essence', 'Diesel'], '1.1-1.5T Mitsubishi / 1.5 CDi'),
        m('Fortwo (W451) & Electric Drive', 2007, 2015, ['Essence', 'Diesel', 'Électrique'], '1.0L / 1.0T Brabus / 0.8 CDi / EV'),
        m('Fortwo & Forfour (W453 / EQ)', 2014, 2024, ['Essence', 'Électrique'], '0.9 TCe / 1.0 SCe / EQ 82 ch (17.6 kWh)'),
        m('#1 / #3 / #5 (Électrique SEA Geely)', 2022, 2026, ['Électrique'], '272-646 ch Brabus (49-100 kWh)')
      ]
    },
    {
      id: 'ssangyong', name: 'SsangYong', aliases: ['Ssangyong', 'KGM', 'KG Mobility'], country: 'Corée du Sud', category: 'Auto', color: '#2563eb',
      wmi: ['KPT'], protocols: 'Mercedes 14-pin / KWP2000 / CAN (Delphi / Bosch)',
      models: [
        m('Musso / Korando (KJ) / Rexton I', 1993, 2006, ['Essence', 'Diesel'], '2.3-3.2L Mercedes / 2.7 XDi / 2.9 TD'),
        m('Rexton II / Rexton W / Rexton G4', 2006, 2026, ['Diesel', 'Essence'], '2.0-2.2-2.7 XDi / e-XDi'),
        m('Actyon / Kyron / Rodius / Stavic / Turismo', 2004, 2019, ['Diesel', 'Essence'], '2.0-2.2-2.7 XDi'),
        m('Korando C / Korando (C300) / e-Motion EV', 2010, 2026, ['Essence', 'Diesel', 'Électrique'], '1.5T GDI / 1.6-2.0-2.2 Diesel / EV'),
        m('Tivoli / Tivoli XLV / Tivoli Grand', 2015, 2026, ['Essence', 'Diesel', 'GPL'], '1.2T / 1.5T / 1.6 e-XGi / 1.6 e-XDi'),
        m('Torres / Torres EVX / Musso Pickup', 2018, 2026, ['Essence', 'Diesel', 'Électrique'], '1.5T GDI / 2.2 e-XDi / EVX 73.4 kWh')
      ]
    },
    {
      id: 'subaru', name: 'Subaru', aliases: [], country: 'Japon', category: 'Auto', color: '#1d4ed8',
      wmi: ['JF1', 'JF2', '4S3', '4S4'], protocols: 'SSM I (9-pin) / SSM II ISO 9141 / CAN (SSM III/IV)',
      models: [
        m('Justy / Vivio / Rex / Trezia / Stella', 1994, 2016, ['Essence', 'Diesel'], '1.0-1.3i / 1.4 D4D'),
        m('Impreza (GC/GF / GD/GG / GE/GH / GJ/GP / GT / GU) & WRX STI', 1992, 2026, ['Essence', 'Diesel', 'Hybride'], '1.5-2.5T Boxer / 2.0D EE20 / e-Boxer'),
        m('Legacy & Outback (BG / BH / BL/BP / BM/BR / BS / BT)', 1989, 2026, ['Essence', 'Diesel'], '2.0-3.6L Flat-4/6 / 2.0D Boxer Diesel'),
        m('Forester (SF / SG / SH / SJ / SK / SL)', 1997, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-2.5L / 2.0-2.5T / 2.0D / e-Boxer 150 ch'),
        m('XV / Crosstrek (GP / GT / GU)', 2011, 2026, ['Essence', 'Diesel', 'Hybride'], '1.6-2.0L / 2.0D / 2.0 e-Boxer'),
        m('Tribeca (B9) / Levorg / BRZ', 2005, 2026, ['Essence'], '1.6-2.0-2.4T / 3.0-3.6L H6 / 2.0-2.4L FA20-FA24'),
        m('Solterra (Électrique)', 2022, 2026, ['Électrique'], 'e-TNGA AWD 218 ch (71.4 kWh)')
      ]
    },
    {
      id: 'suzuki', name: 'Suzuki', aliases: ['Suzuki Moto'], country: 'Japon', category: 'Auto', color: '#dc2626',
      wmi: ['JS1', 'JS2', 'JS3', 'JSA', 'TSM', '2S3', 'VSE', 'MA3'], protocols: 'SDL / ISO 9141 / KWP2000 / CAN / SDS (Moto 6-pin)',
      models: [
        m('Alto / Celerio / Wagon R+ / Splash / Ignis', 1994, 2026, ['Essence', 'Diesel', 'Hybride'], '0.8-1.2 DualJet / SHVS MHEV / 1.3 DDiS'),
        m('Swift (SF / RS / AZ / A2L / ZED)', 1995, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0 BoosterJet / 1.2-1.6 Sport / 1.4T / 1.3 DDiS'),
        m('Baleno / Liana / SX4 / SX4 S-Cross / Kizashi', 1995, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0-1.4 BoosterJet / 1.5 Hybrid / 1.6-2.0 DDiS'),
        m('Jimny (FJ / JB74) & Samurai', 1995, 2026, ['Essence', 'Diesel'], '1.3-1.5L / 1.5 DDiS K9K'),
        m('Vitara / Grand Vitara (FT / JT / LY) & e Vitara', 1995, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.4-1.6-2.7 V6 / 1.6-2.0 DDiS / e Vitara EV'),
        m('Swace / Across (Base Toyota)', 2020, 2026, ['Hybride'], '1.8 Hybrid / 2.5 PHEV 306 ch'),
        m('Motos Suzuki (GSX-R / GSX-S / V-Strom / Bandit / Hayabusa / Burgman)', 2000, 2026, ['Essence'], '6-pin SDS / Euro 5 CAN')
      ]
    },
    {
      id: 'tata', name: 'Tata', aliases: ['Tata Motors'], country: 'Inde', category: 'Auto', color: '#2563eb',
      wmi: ['MAT'], protocols: 'OBD-II CAN / KWP2000 / SAE J1939 (Camions Prima/Signa)',
      models: [
        m('Indica / Indigo / Indica Vista / Manza', 1998, 2018, ['Essence', 'Diesel'], '1.2-1.4L / 1.3 Quadrajet / 1.4 TDI'),
        m('Nano / Tiago / Tigor / Altroz', 2008, 2026, ['Essence', 'Diesel', 'Électrique', 'GNC'], '1.2L Revotron / 1.5 Revotorq / EV'),
        m('Safari / Sumo / Xenon / Telcoline / Aria / Hexa', 1998, 2026, ['Diesel'], '2.0 Kryotec / 2.2 DICOR-Varicor / 3.0 DICOR'),
        m('Nexon / Punch / Harrier / Curvv', 2017, 2026, ['Essence', 'Diesel', 'Électrique', 'GNC'], '1.2T / 1.5-2.0 Diesel / Nexon.ev & Punch.ev')
      ]
    },
    {
      id: 'toyota', name: 'Toyota', aliases: [], country: 'Japon', category: 'Auto', color: '#dc2626',
      wmi: ['JT1', 'JT2', 'JT3', 'JT4', 'JTD', 'JTE', 'JTM', 'JTN', 'SB1', 'VNK', 'NM0', '2T1', '4T1', '5TD', 'MR0'], protocols: 'Toyota 22-pin / ISO 9141 / KWP2000 / CAN / Techstream / HV ECU',
      models: [
        m('Aygo / Aygo X / iQ', 2005, 2026, ['Essence', 'Diesel'], '1.0 VVT-i / 1.4 HDi'),
        m('Yaris (XP10 / XP90 / XP130 / XP210) & Yaris Cross', 1999, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0-1.5 VVT-i / 1.6T GR / 1.4 D-4D / 1.5 Hybrid'),
        m('Corolla / Auris (E110 à E210) & Corolla Cross', 1995, 2026, ['Essence', 'Diesel', 'Hybride'], '1.2T-1.8L / 1.4-2.2 D-4D / 1.8 & 2.0 Hybrid'),
        m('Prius (NHW10 / XW20 / XW30 / XW50 / XW60)', 1997, 2026, ['Hybride'], '1.5-1.8-2.0 HSD / Prius Plug-in PHEV'),
        m('C-HR (AX10 / AX20) & bZ4X / Urban Cruiser EV', 2016, 2026, ['Essence', 'Hybride', 'Électrique'], '1.2T / 1.8-2.0 Hybrid & PHEV / bZ4X EV 71.4 kWh'),
        m('Avensis / Carina E / Camry / Crown / Mirai', 1992, 2026, ['Essence', 'Diesel', 'Hybride', 'Hydrogène'], '1.6-2.5L / 2.0-2.2 D-4D / 2.5 Hybrid / Mirai FCEV'),
        m('RAV4 (XA10 / XA20 / XA30 / XA40 / XA50)', 1994, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-2.5L / 2.0-2.2 D-4D / 2.5 Hybrid & PHEV 306 ch'),
        m('Land Cruiser (90/100/120/150/200/250/300) & 4Runner / Sequoia', 1990, 2026, ['Essence', 'Diesel', 'Hybride'], '2.8-3.0 D-4D / 3.3-4.5 V8 D-4D / 3.5TT / i-Force Max'),
        m('Hilux (N140 / AN10 / AN120 / AN130) & Tacoma / Tundra', 1995, 2026, ['Essence', 'Diesel', 'Hybride'], '2.4-2.5-2.8-3.0 D-4D / MHEV 48V'),
        m('MR2 / Celica / GT86 / GR86 / GR Supra', 1993, 2026, ['Essence'], '1.8-2.0L / 2.4L Boxer / 2.0T-3.0T I6 (BMW B48/B58)'),
        m('Proace / Proace City / Proace Max / Hiace', 1995, 2026, ['Diesel', 'Électrique'], '1.5-2.0-2.2 D / 2.5 D-4D / EV')
      ]
    },
    {
      id: 'triumph', name: 'Triumph', aliases: ['Triumph Motorcycles'], country: 'Royaume-Uni', category: 'Moto', color: '#dc2626',
      wmi: ['SMT'], protocols: 'ISO 9141-2 / KWP2000 / OBD-II CAN (Euro 4-5) / TuneECU',
      models: [
        m('Bonneville / T100 / T120 / Thruxton / Scrambler 900-1200', 2001, 2026, ['Essence'], 'Bicylindre parallèle 790-865-900-1200 cm³'),
        m('Street Triple 675 / 765 & Daytona 675 / 660', 2006, 2026, ['Essence'], '3-cylindres en ligne 660-675-765 cm³'),
        m('Speed Triple 955i / 1050 / 1200 RS-RR', 1999, 2026, ['Essence'], '3-cylindres en ligne 955-1160 cm³'),
        m('Tiger 800 / 850 / 900 / 1050 / 1200 / Sport 660', 2001, 2026, ['Essence'], '3-cylindres en ligne'),
        m('Rocket III / Rocket 3 R & GT', 2004, 2026, ['Essence'], '3-cylindres 2294-2458 cm³'),
        m('Trident 660 / Speed 400 / Scrambler 400 X', 2021, 2026, ['Essence'], '3-cylindres 660 / Mono 398 cm³')
      ]
    },
    {
      id: 'vauxhall', name: 'Vauxhall', aliases: [], country: 'Royaume-Uni', category: 'Auto', color: '#dc2626',
      wmi: ['W0L', 'W0V', 'VXK', 'VXE'], protocols: 'GM ALDL / ISO 9141 / KWP2000 / GMLAN CAN / Stellantis DiagBox',
      models: [
        m('Corsa (B / C / D / E / F) & Corsa Electric', 1993, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.0-1.6T VXR / 1.2 Turbo / 1.3-1.7 CDTi / EV'),
        m('Astra (F / G / H / J / K / L) & Astra Electric', 1991, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2-2.0T VXR / 1.3-2.0 CDTi / PHEV / EV'),
        m('Vectra / Insignia (A / B) / Monaro / VXR8', 1995, 2022, ['Essence', 'Diesel'], '1.5-2.8 V6 / 5.7-6.2L LS V8 / 1.6-2.0 CDTi'),
        m('Meriva / Zafira / Crossland / Mokka / Grandland / Frontera', 1999, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.2-1.6T / 1.5-2.0 Diesel / Mokka & Grandland EV'),
        m('Combo / Vivaro / Movano', 1994, 2026, ['Diesel', 'Électrique'], '1.3-2.5 CDTi / BlueHDi / EV')
      ]
    },
    {
      id: 'volkswagen', name: 'Volkswagen', aliases: ['VW'], country: 'Allemagne', category: 'Auto', color: '#1d4ed8',
      wmi: ['WVW', 'WV1', 'WV2', 'WVG', '3VW', '1VW', '9BW'], protocols: 'VAG KWP1281 / KWP2000 / CAN / UDS / SFD (2020+) / VCDS-ODIS',
      models: [
        m('Lupo / Fox / Up! / e-Up!', 1998, 2023, ['Essence', 'Diesel', 'Électrique', 'GNC'], '1.0-1.4-1.6 GTI / 1.2-1.7 SDI-TDI / EV 83 ch'),
        m('Polo (6N / 9N / 6R / 6C / AW)', 1994, 2026, ['Essence', 'Diesel', 'GNC'], '1.0-2.0 TSI GTI / 1.2-1.9 TDI'),
        m('Golf (III / IV / V / VI / VII / VIII)', 1991, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique', 'GNC'], '1.0-2.0 TSI GTI-R / 1.6-2.0 TDI / GTE PHEV / e-Golf'),
        m('Passat (B4 / B5 / B6 / B7 / B8 / B9) & Arteon / CC', 1993, 2026, ['Essence', 'Diesel', 'Hybride'], '1.4-2.0 TSI / 1.6-2.0 TDI / GTE PHEV 204-272 ch'),
        m('Jetta / Bora / Vento / New Beetle / Scirocco / Eos', 1995, 2024, ['Essence', 'Diesel'], '1.2-2.0 TSI / 1.9-2.0 TDI'),
        m('Touran / Sharan / Tiguan / T-Roc / T-Cross / Taigo', 1995, 2026, ['Essence', 'Diesel', 'Hybride'], '1.0-2.0 TSI / 1.6-2.0 TDI / eHybrid PHEV'),
        m('Touareg (7L / 7P / CR) & Amarok', 2002, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-3.0-5.0 TDI / V10 TDI / 3.0 V6 eHybrid PHEV'),
        m('ID.3 / ID.4 / ID.5 / ID.7 / ID. Buzz (100% Électrique)', 2019, 2026, ['Électrique'], 'MEB 145-340 ch GTX (52-86 kWh)'),
        m('Caddy / Transporter T4-T5-T6-T7 / Multivan / Crafter', 1990, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], '1.9-2.5 TDI / 2.0 BiTDI / eHybrid / ABT e-Transporter')
      ]
    },
    {
      id: 'volvo', name: 'Volvo', aliases: [], country: 'Suède', category: 'Auto / Poids lourd', color: '#1e3a8a',
      wmi: ['YV1', 'YV4', 'YV2', 'LVY', '7JR'], protocols: 'ISO 9141 / Volvo D2-CAN / DiCE-VIDA / DoIP (SPA/CMA) / J1939 (Trucks)',
      models: [
        m('850 / S70 / V70 / C70 / 940 / 960 / S90', 1991, 2006, ['Essence', 'Diesel'], '2.0-2.5T 5-cyl / 2.5 TDI'),
        m('S40 / V40 / V50 / C30', 1995, 2019, ['Essence', 'Diesel'], '1.5-2.5 T5 / 1.6-2.0 D2-D4'),
        m('S60 / V60 / S80 / V70 / XC70 / V90 / S90', 1998, 2026, ['Essence', 'Diesel', 'Hybride'], 'T3-T8 / D2-D5 / Recharge T6-T8 PHEV'),
        m('XC40 / EX40 / EC40 (C40) / EX30 / EX90', 2017, 2026, ['Essence', 'Diesel', 'Hybride', 'Électrique'], 'T2-T5 / Recharge PHEV / EV 238-517 ch'),
        m('XC60 (I & II)', 2008, 2026, ['Essence', 'Diesel', 'Hybride'], '2.0-2.4 D3-D5 / B4-B6 MHEV / T6-T8 Recharge PHEV'),
        m('XC90 (I & II)', 2002, 2026, ['Essence', 'Diesel', 'Hybride'], '2.4 D5 / 3.2-4.4 V8 / B5-B6 / T8 Recharge PHEV'),
        m('Volvo Trucks (FH / FM / FMX / FL / FE)', 1998, 2026, ['Diesel', 'Électrique', 'GNL'], 'D11 / D13 / D16 / Electric (SAE J1939 / J1708)')
      ]
    },
    {
      id: 'yamaha', name: 'Yamaha', aliases: ['Yamaha Motor'], country: 'Japon', category: 'Moto', color: '#1d4ed8',
      wmi: ['JY1', 'JYA', 'JY3', 'VG5', 'LPR'], protocols: 'Yamaha K-Line 3/4-pin / OBD-II CAN 6-pin (Euro 5) / YDT',
      models: [
        m('MT-03 / MT-07 / MT-09 / MT-10 / MT-125', 2013, 2026, ['Essence'], 'Mono 125 / CP2 689 / CP3 890 / CP4 998 cm³'),
        m('Tracer 7 / Tracer 9 (GT) / Tenere 700 / XT1200Z Super Tenere', 2010, 2026, ['Essence'], 'CP2 689 / CP3 890 / Bicylindre 1199 cm³'),
        m('YZF-R125 / R3 / R6 / R7 / R9 / R1', 2002, 2026, ['Essence'], 'Sportives Mono / CP2 / CP3 / 4-cyl Crossplane'),
        m('FZ6 / FZ8 / FZ1 / Fazer / XJ6 / XJR1300', 2004, 2016, ['Essence'], '4-cylindres 599-1251 cm³'),
        m('XSR 125 / XSR 700 / XSR 900 / Niken', 2016, 2026, ['Essence'], 'Mono / CP2 / CP3'),
        m('TMAX 500 / 530 / 560 & XMAX 125 / 300 / 400 / NMAX', 2004, 2026, ['Essence'], 'Maxi-Scooters Injection EFI / Euro 5 CAN')
      ]
    },
    {
      id: 'zotye', name: 'Zotye', aliases: ['Zotye Auto'], country: 'Chine', category: 'Auto', color: '#475569',
      wmi: ['LJC', 'LJD', 'LZ5'], protocols: 'OBD-II CAN (ISO 15765) / KWP2000 (Bosch / Delphi / Mitsubishi)',
      models: [
        m('2008 / 5008 / Nomad (Base Daihatsu Terios)', 2006, 2014, ['Essence'], '1.3L / 1.5L / 1.6L Mitsubishi 4G13-4G15'),
        m('Z100 / Z200 / Z300 / Z500 / Z700', 2011, 2021, ['Essence'], '1.0L / 1.5L / 1.5T / 1.8T'),
        m('T200 / T300 / T500 / T600 / T700 / T800', 2013, 2023, ['Essence'], '1.5T / 1.8T / 2.0T'),
        m('SR7 / SR9 / Damai X5 / X7', 2015, 2020, ['Essence'], '1.5T / 1.8T / 2.0T'),
        m('E200 / E30 / Cloud 100 (Électrique)', 2014, 2022, ['Électrique'], 'Citadine Électrique')
      ]
    }
  ];

  global._VEH_PARTS = global._VEH_PARTS || [];
  global._VEH_PARTS.push(...CATALOG_PART_5);

  // ── Assemblage complet + tri alphabétique strict (FR) ──────────────────────
  const catalog = global._VEH_PARTS.slice().sort((a, b) =>
    a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' })
  );
  delete global._VEH_PARTS;

  global.VEHICLES_CATALOG = catalog;

  // ── Index rapides par ID / Nom / Alias ─────────────────────────────────────
  const brandIndex = {};
  catalog.forEach(b => {
    brandIndex[b.name.toLowerCase()] = b;
    brandIndex[b.id.toLowerCase()] = b;
    (b.aliases || []).forEach(al => {
      brandIndex[al.toLowerCase()] = b;
    });
  });

  global.findVehicleBrand = function (nameOrAlias) {
    if (!nameOrAlias) return null;
    const q = String(nameOrAlias).trim().toLowerCase();
    if (brandIndex[q]) return brandIndex[q];
    return catalog.find(b =>
      b.name.toLowerCase() === q ||
      q.includes(b.name.toLowerCase()) ||
      (b.aliases || []).some(al => q.includes(al.toLowerCase()))
    ) || null;
  };

  // ── Format CAR_MODELS rétrocompatible avec dashboard_pro & diagnostic_pro ─
  const carModels = {};
  catalog.forEach(b => {
    const formatted = b.models.map(md =>
      `${md.name} (${md.years})${md.engines ? ' — ' + md.engines : ''}`
    );
    carModels[b.name] = formatted;
    (b.aliases || []).forEach(al => {
      if (!carModels[al]) carModels[al] = formatted;
    });
  });
  carModels['Autre'] = ['Véhicule OBD-II Standard (1996–présent)'];
  global.CAR_MODELS = carModels;

  // ── Retourne la liste d'années disponibles pour un modèle donné ────────────
  global.getYearsForModel = function (brandName, modelValue) {
    const brand = global.findVehicleBrand(brandName);
    if (!brand) return [];
    const mv = String(modelValue || '').trim().toLowerCase();
    const matched = brand.models.find(md =>
      mv === md.name.toLowerCase() || mv.startsWith(md.name.toLowerCase() + ' (')
    ) || (mv.length >= 2 ? brand.models.find(md => md.name.toLowerCase().includes(mv)) : null);
    const start = matched ? matched.start : 1995;
    const end = matched ? Math.min(matched.end || 2026, 2026) : 2026;
    const years = [];
    for (let y = end; y >= start; y--) years.push(y);
    return years;
  };

  // ── Table globale WMI (3 caractères + 2 caractères) ────────────────────────
  const primaryWmiOverrides = {
    'ZFA': 'Fiat',
    'VF1': 'Renault',
    'VF7': 'Citroën',
    'KMH': 'Hyundai',
    'KNM': 'Samsung',
    'LHG': 'Haval / GWM',
    '1C4': 'Jeep',
    '2C3': 'Chrysler',
    'NM0': 'Ford',
    'MAJ': 'Ford'
  };
  const wmiMap = {};
  catalog.forEach(b => {
    (b.wmi || []).forEach(prefix => {
      const p = prefix.toUpperCase();
      if (!wmiMap[p] || primaryWmiOverrides[p] === b.name) {
        wmiMap[p] = {
          make: b.name,
          country: b.country,
          category: b.category,
          protocols: b.protocols
        };
      }
    });
  });
  global.WMI_GLOBAL_MAP = wmiMap;

  global.decodeWmiGlobal = function (vin) {
    const clean = String(vin || '').toUpperCase().trim();
    if (clean.length < 3) return null;
    for (const len of [4, 3, 2]) {
      const pref = clean.substring(0, len);
      if (wmiMap[pref]) return { wmi: pref, ...wmiMap[pref] };
    }
    return null;
  };
})(typeof window !== 'undefined' ? window : globalThis);
