# check_size.py — arrête la compilation si firmware.bin ne tient pas dans la partition app0.
#
# Le « Flash: 99.9 % » de PlatformIO compte le code, pas les en-têtes de l'image : le 2026-12-07,
# un firmware.bin de 1 970 976 octets (partition de 1 966 080) a été flashé ; le chargeur de
# démarrage le refusait et l'ESP32 redémarrait en boucle (rst:0x3 SW_RESET après « entry »).
# Une compilation qui échoue ici n'est pas téléversée.
Import("env")  # noqa: F821 (fourni par PlatformIO)

import csv
import os


def _size(text):
    t = text.strip().upper()
    if t.startswith("0X"):
        return int(t, 16)
    if t.endswith("K"):
        return int(t[:-1]) * 1024
    if t.endswith("M"):
        return int(t[:-1]) * 1024 * 1024
    return int(t)


def _app_partition_size(env):
    path = env.subst("$PARTITIONS_TABLE_CSV")
    if not path or not os.path.isfile(path):
        return None
    with open(path, newline="") as f:
        for row in csv.reader(f):
            cells = [c.strip() for c in row]
            if len(cells) >= 5 and not cells[0].startswith("#") and cells[1] == "app":
                return _size(cells[4])
    return None


def check_bin_size(source, target, env):
    bin_path = str(target[0])
    size = os.path.getsize(bin_path)
    part = _app_partition_size(env)
    if part is None:
        print("[taille] partition app introuvable : verification sautee")
        return
    free = part - size
    # Messages en ASCII : la console Windows abîme les accents
    print("[taille] firmware.bin %d octets / partition %d : %s %d octets"
          % (size, part, "libres" if free >= 0 else "DEPASSEMENT de", abs(free)))
    if free < 0:
        # Supprimé : un téléversement suivant sans changement de code ne doit pas le reprendre
        os.remove(bin_path)
        print("[taille] ERREUR : trop gros, l'ESP32 redemarrerait en boucle. Rien n'est televerse.")
        env.Exit(1)


env.AddPostAction("$BUILD_DIR/${PROGNAME}.bin", check_bin_size)  # noqa: F821
