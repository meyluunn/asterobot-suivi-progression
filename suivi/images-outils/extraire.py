import UnityPy,warnings,json,os,re
warnings.filterwarnings("ignore")
UnityPy.config.FALLBACK_UNITY_VERSION=open("unity_version.txt").read().strip()
P="/Applications/Ankama/Dofus-dofus3/DofusContent/Content/Picto/"
def sortir(f,motif,dossier,garder=None):
    e=UnityPy.load(P+f); n=0; vus=set()
    for k,o in e.container.items():
        m=re.search(motif,k)
        if not m or o.type.name!="Texture2D" or m.group(1) in vus or garder is not None and int(m.group(1)) not in garder: continue
        vus.add(m.group(1))
        try: o.read().image.convert("RGBA").save(f"images/{dossier}/{m.group(1)}.png",optimize=False); n+=1
        except Exception as x: print("raté",k,repr(x)[:80])
    print(dossier,n,"images",flush=True)
sortir("UI/class_assets_.bundle",r"heads/big/Head_(\d+)\.png","heads")
sortir("UI/job_assets_2x.bundle",r"jobs/2x/(\d+)\.png","jobs")
sortir("Items/item_assets_2x.bundle",r"items/2x/(\d+)\.png","items",set(json.load(open("icones.json"))))
