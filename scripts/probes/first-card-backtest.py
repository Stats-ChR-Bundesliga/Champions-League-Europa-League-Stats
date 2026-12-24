import json,math,sys
from collections import defaultdict
R='/home/claude/champions-league-europa-league-stats/data/'
LG=['ucl','uel','epl','laliga','seriea','bundesliga','superleague']
CUTS=[20,26,30];K=10
def cards(m,i): return (m['s'].get('yellow') or [0,0])[i]+(m['s'].get('red') or [0,0])[i]
def ok(m):
  fc=m.get('fc')
  return fc and all((cards(m,i)==0)==(fc[i] is None) for i in (0,1))
def first(m):
  v=[x for x in m['fc'] if x is not None]; return min(v) if v else None
res={}
for lg in LG:
  ms=[]
  for i,f in enumerate([f'{lg}-2024-2025',f'{lg}-2025-2026',lg]):
    for m in json.load(open(R+f+'.json'))['matches']:
      if m.get('done') and ok(m): m['_season']=i; ms.append(m)
  ms.sort(key=lambda m:m['date'])
  for cut in CUTS:
    st={'base':[], 'a':[], 'b':[], 'g':[], 'ab':[],'ab5':[],'b5':[],'bx':[],'b5x':[]}; ys=[]
    H=defaultdict(list);A=defaultdict(list);RF=defaultdict(list)  # lists of (early, totalcards)
    RFres=defaultdict(lambda:[0.0,0.0]) # ref: sum obs, sum pred(b)
    prior=[]; c=None; lastfit=-1
    for idx,m in enumerate(ms):
      y=1 if (first(m) is not None and first(m)<=cut) else 0
      C=cards(m,0)+cards(m,1); rid=(m.get('ref') or {}).get('id')
      if len(prior)>=150:
        n=len(prior); lp=sum(p[0] for p in prior)/n; Lc=sum(p[1] for p in prior)/n
        sh=lambda L:(sum(e for e,_ in L)+K*lp)/(len(L)+K)
        parts=[sh(H[m['h']]),sh(A[m['a']])]+([sh(RF[rid])] if rid and RF[rid] else [])
        pa=sum(parts)/len(parts)
        ix=lambda L:((sum(t for _,t in L)+K*Lc)/(len(L)+K))/Lc
        lam=Lc*ix(H[m['h']])*ix(A[m['a']])*(ix(RF[rid]) if rid and RF[rid] else 1)
        if c is None or idx-lastfit>=25:
          # fit c: P=1-exp(-c*lam_i) using stored lam on prior evaluated-capable matches
          best=None
          for cc in [x/1000 for x in range(20,400,2)]:
            ll=0
            for (e,_,l) in prior[-1200:]:
              if l is None: continue
              p=1-math.exp(-cc*l); p=min(max(p,1e-4),1-1e-4); ll+= math.log(p) if e else math.log(1-p)
            if best is None or ll>best[0]: best=(ll,cc)
          c=best[1]; lastfit=idx
        pb=1-math.exp(-c*lam)
        o,pp=RFres[rid] if rid else (0,0)
        f=(o+K*lp)/(pp+K*lp) if rid else 1
        pg=1-math.exp(-(-math.log(1-pb))*f)
        if m['_season']>=1:
          ys.append(y); st['base'].append(lp); st['a'].append(pa); st['b'].append(pb); st['g'].append(pg); st['ab'].append((pa+pb)/2); st['ab5'].append(lp+0.5*((pa+pb)/2-lp)); st['b5'].append(lp+0.5*(pb-lp)); px=1-(1-lp)**(lam/Lc); st['bx'].append(px); st['b5x'].append(lp+0.5*(px-lp))
        if rid: RFres[rid][0]+=y; RFres[rid][1]+=pb
      else:
        lam=None
        if len(prior)>=1:
          pass
      # store lam for fitting (compute lam even in warmup with simple means)
      if len(prior)>=150: pl=lam
      else: pl=None
      prior.append((y,C,pl))
      H[m['h']].append((y,C));A[m['a']].append((y,C))
      if rid: RF[rid].append((y,C))
    out={}
    for k,ps in st.items():
      br=sum((p-y)**2 for p,y in zip(ps,ys))/len(ys)
      ll=-sum(math.log(min(max(p,1e-6),1-1e-6)) if y else math.log(1-min(max(p,1e-6),1-1e-6)) for p,y in zip(ps,ys))/len(ys)
      out[k]=(br,ll)
    res[(lg,cut)]=(len(ys),sum(ys)/len(ys),out)
    print(lg,cut,len(ys),'%.2f'%(sum(ys)/len(ys)),' '.join(f"{k}:{v[0]:.4f}/{v[1]:.4f}" for k,v in out.items()),flush=True)
# totals
for cut in CUTS:
  tot=defaultdict(lambda:[0,0]);N=0
  for (lg,c),(n,_,out) in res.items():
    if c!=cut: continue
    N+=n
    for k,(b,l) in out.items(): tot[k][0]+=b*n; tot[k][1]+=l*n
  print('ALL',cut,N,' '.join(f"{k}:{v[0]/N:.4f}/{v[1]/N:.4f}" for k,v in tot.items()))
json.dump({f'{a}|{b}':v for (a,b),v in res.items()},open('/home/claude/bt/fc_res.json','w'))
