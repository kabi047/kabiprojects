# Usage: exif.py add <jpg>   -> writes GPS + camera make into the JPEG
#        exif.py read <jpg>  -> prints "gps=<bool> make=<value>"
import sys
from PIL import Image
cmd, path = sys.argv[1], sys.argv[2]
im = Image.open(path)
ex = im.getexif()
if cmd == "add":
    ex[0x010F] = "TestCam"
    ex[0x8825] = {1: "N", 2: (48.0, 51.0, 0.0), 3: "E", 4: (2.0, 17.0, 0.0)}
    im.save(path, exif=ex, quality=92)
else:
    print(f"gps={bool(ex.get_ifd(0x8825))} make={ex.get(0x010F, '')}")
