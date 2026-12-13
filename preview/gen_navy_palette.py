import re,sys,os
p=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','worker','public','theme.css')
s=open(p).read()
MARK='/* ================= CHỐT MỚI: xanh da trời'
start=s.index(MARK)
END='/* ===== NAVY (auto-generated'
if END in s: s=s[:s.index(END)].rstrip()+'\n'
src=s[start:]
M={'#0284c7':'#1e40af','#38bdf8':'#3b82f6','#0ea5e9':'#2563eb','#0369a1':'#1e3a8a','#075985':'#1e3a8a','#062a43':'#0a1433',
'#03466e':'#172554','#e0f2fe':'#dbeafe','#bae6fd':'#bfdbfe','#7dd3fc':'#93c5fd','#f0f9ff':'#eff6ff','#cfe8f7':'#d4def5','#e8f6fe':'#eaf0fd',
'#06121c':'#070d1c','#0b1d2b':'#0d1630','#173246':'#1c2a4d','#e8f4fc':'#e8eefc','#9bb8cc':'#a3b1d1','#0c2a40':'#14224a','#03141f':'#050a1a',
'#06385a':'#0f1f4d','#04263b':'#0a1638','#081a27':'#0a1228','#0e2536':'#111d3d','#2b6f99':'#2f4f9a','#04182a':'#050b22','#073b5f':'#13286b',
'#06223a':'#0b1640','#22d3ee':'#3b82f6','#b9d9ee':'#b8c6e8','#0c4a6e':'#172554','#1e3a8a':'#1e3a8a',
'14,165,233':'37,99,235','2,132,199':'30,64,175','3,105,161':'30,58,138','125,211,252':'147,197,253','56,189,248':'59,130,246',
'4,30,48':'8,16,48','2,30,50':'5,12,40','2,50,90':'10,25,80','6,34,58':'11,22,64'}
rx=re.compile('|'.join(re.escape(k) for k in sorted(M,key=len,reverse=True)),re.I)
def mapc(t): return rx.sub(lambda m:M[m.group(0).lower()],t)
def split_sel(sel):
    out,d,cur=[],0,''
    for ch in sel:
        if ch in '([':d+=1
        if ch in ')]':d-=1
        if ch==',' and d==0: out.append(cur);cur=''
        else: cur+=ch
    out.append(cur); return [x.strip() for x in out]
def pref(sel):
    r=[]
    for x in split_sel(sel):
        if '[data-palette="sky"]' in x: r.append(x.replace('[data-palette="sky"]','[data-palette="navy"]'))
        elif re.match(r'html\[data-palette(=|\])',x): return None
        elif x.startswith('html[data-theme="dark"]'): r.append(x.replace('html[data-theme="dark"]','html[data-theme="dark"][data-palette="navy"]',1))
        elif x.startswith('html') or x.startswith(':root'): return None
        else: r.append('html[data-palette="navy"] '+x)
    return ','.join(r)
def blocks(t):
    i,n,out=0,len(t),[]
    while i<n:
        if t.startswith('/*',i): i=t.index('*/',i)+2; continue
        if t[i].isspace(): i+=1; continue
        j=t.index('{',i); head=t[i:j].strip(); d=1; k=j+1
        while d:
            if t[k]=='{':d+=1
            elif t[k]=='}':d-=1
            k+=1
        out.append((head,t[j+1:k-1])); i=k
    return out
def gen(t):
    res=[]
    for head,body in blocks(t):
        if head.startswith('@keyframes'): continue
        if head.startswith('@'):
            inner=gen(body)
            if inner: res.append(head+'{'+''.join(inner)+'}')
            continue
        if not rx.search(body) and 'data-palette="sky"' not in head: continue
        sel=pref(head)
        if sel: res.append(sel+'{'+mapc(body)+'}')
    return res
out=gen(src)
# đậm hơn cho thanh menu và khối hero (dark blue)
EXTRA='''html[data-palette="navy"]{--bar-1:#0b1640;--bar-2:#1e3a8a;--hero-1:#060c24;--hero-2:#0f1f57;--hero-3:#1e3a8a}
html[data-theme="dark"][data-palette="navy"]{--bar-1:#060c24;--bar-2:#13286b;--hero-1:#040818;--hero-2:#0b1640;--hero-3:#172554}
html[data-palette="navy"] .sidebar{box-shadow:0 2px 14px rgba(11,22,64,.35)}
'''
s+='\n'+END+' từ bảng "sky": xanh dương đậm + vàng dịu; sửa gen.py rồi chạy lại, đừng sửa tay) ===== */\n'+'\n'.join(out)+'\n'+EXTRA
open(p,'w').write(s); print(len(out),'rules')
