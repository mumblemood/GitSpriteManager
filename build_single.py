"""Baut SpriteManager.html: index.html mit eingebetteten Skripten (eine Datei zum Weitergeben)."""
import re,sys,os
d=os.path.dirname(os.path.abspath(__file__))
h=open(os.path.join(d,'index.html')).read()
h=re.sub(r'<script src="([\w.]+)"></script>',lambda m:'<script>\n'+open(os.path.join(d,m.group(1))).read()+'\n</script>',h)
open(sys.argv[1] if len(sys.argv)>1 else os.path.join(d,'SpriteManager.html'),'w').write(h)
