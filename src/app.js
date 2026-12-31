{
/* ---------- Outils ---------- */
const $=i=>document.getElementById(i);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const iso=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const day=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Paris'});
const ouvres=(s,n)=>{const d=day(s),p=n<0?-1:1;while(n){d.setDate(d.getDate()+p);if(d.getDay()%6)n-=p}return iso(d)};
const fd=s=>day(s).toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'});
const fc=s=>day(s).toLocaleDateString('fr-FR');
const eur=n=>n.toLocaleString('fr-FR',{style:'currency',currency:'EUR'});
const nb=n=>n.toLocaleString('fr-FR');
const cents=n=>Math.round(n*100)/100;

const ht=f=>cents(f.qty*f.price),tva=f=>cents(ht(f)*.2),ttc=f=>cents(ht(f)+tva(f));

const STEPS=['Saisie','En production','Livrée','Facturée'];
const DE={client:'Déposé par vous',atelier:'Envoyé par l’atelier',chiffrage:'Repris du chiffrage'};
const VERSION='{{VERSION}}';
const sylob=()=>S.source==='sylob';
const cmd=id=>S.orders.find(o=>String(o.id)===String(id));
const lienCmd=id=>'#commande-'+encodeURIComponent(id);
const art=r=>S.catalogue.find(c=>c[0]===r);

/* ---------- État ----------
   S réunit ce que le serveur envoie (commandes, factures, chiffrages, noms, journal)
   et les réglages propres à cet écran (LOCAL), gardés dans le navigateur. */
const KEY='espace-client-ecran-1',LOCAL=['draft','tab','open','filt','tri','erpo','vus'];
let S={draft:{},tab:'sc',open:null,filt:{o:'toutes',f:'toutes'},tri:{},erpo:24117,vus:{},fresh:null,log:[],lus:[],jlog:[],sc:{},version:0};
try{const l=JSON.parse(localStorage.getItem(KEY));if(l)for(const k of LOCAL)if(k in l)S[k]=l[k]}catch{}
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(Object.fromEntries(LOCAL.map(k=>[k,S[k]]))))}catch{}};
const wide=()=>innerWidth>1040;
let tt;const toast=m=>{$('toast').textContent=m;clearTimeout(tt);tt=setTimeout(()=>$('toast').textContent='',5000)};
const journal=()=>{S.log=[...S.lus,...S.jlog].sort((a,b)=>b.t-a.t).slice(0,40);S.sc={...S.jsc,...S.vus}};
// Les lectures sont notées sur cet écran, les écritures et mises à jour par le serveur
function lu(txt,req,data){if(S.role!=='erp')return;S.lus.unshift({t:Date.now(),h:new Date().toLocaleTimeString('fr-FR'),sens:'lit',txt,req,data});S.lus.length=Math.min(S.lus.length,40);journal();if(S.tab==='log')panel()}

/* ---------- Liaison avec le serveur ---------- */
async function appel(chemin,corps){let r,d;
 try{r=await fetch('/api/'+chemin,corps?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(corps)}:{});if(r.status===401){location.reload();return new Promise(()=>{})}d=await r.json()}
 catch{throw new Error('Pas de connexion. Vérifiez le réseau, puis réessayez.')}
 if(!r.ok)throw new Error(d.erreur||'Une erreur est survenue.');return d}
// Range une réponse, sauf si elle est plus ancienne que ce qui est affiché
function recevoir(d){S.role=d.role;if(!d.S||d.version<=S.version)return false;const {log,sc,...v}=d.S;Object.assign(S,v,{version:d.version,jlog:log||[],jsc:sc||{}});journal();return true}
async function envoyer(chemin,corps={}){const d=await appel(chemin,corps);recevoir(d);return d.resultat}
// Ce qui a changé ailleurs, pour le signaler sur cet écran
function nouveau(av){const f=(!sylob()||av.factures&&S.factures)&&S.invoices.find(x=>!av.invoices.some(y=>y.id===x.id));if(f)return['f'+f.id,`Facture ${f.id} disponible.`];
 for(const o of S.orders){const a=av.orders.find(x=>x.id===o.id);if(!a)return['o'+o.id,`Nouvelle commande ${o.id} reçue.`];if(a.st!==o.st)return['o'+o.id,`Commande ${o.id} : ${etat(o).toLowerCase()}.`];if(a.due!==o.due&&o.due)return['o'+o.id,`Commande ${o.id} : livraison prévue le ${fc(o.due)}.`];if(a.docs.length<o.docs.length)return['o'+o.id,`Nouveau document sur la commande ${o.id}.`]}
 for(const q of S.quotes){const a=av.quotes.find(x=>x.id===q.id);if(!a)return['q'+q.id,`Nouvelle demande de chiffrage ${q.id}.`];if(a.price!==q.price)return['q'+q.id,`Prix de la demande ${q.id} disponible.`]}}
let minuteur,occupe=0,actif=Date.now();
async function suivre(){clearTimeout(minuteur);
 if(!document.hidden&&!occupe)try{const av={day:S.day,source:S.source,orders:S.orders,invoices:S.invoices,factures:S.factures,quotes:S.quotes},d=await appel('etat?v='+S.version);
   if(!occupe&&recevoir(d)){const n=S.day===av.day&&S.source===av.source&&S.orders.length>=av.orders.length?nouveau(av):null;if(n){S.fresh=n[0];toast(n[1])}rafraichir()}
   $('hors').hidden=true}catch{$('hors').hidden=false}
 // Un écran laissé sans surveillance interroge moins souvent
 clearTimeout(minuteur);minuteur=setTimeout(suivre,Date.now()-actif>6e5?15000:3000)}
// Redessine sans perdre une saisie en cours
function rafraichir(){const a=document.activeElement,[n]=lieu();
 if(!['nouveau-chiffrage','nouvelle-commande'].includes(n)){const id=$('main').contains(a)&&a.id,p=['q','ql','com'].includes(id)?a.selectionStart:null;vue();if(id&&$(id)){$(id).focus({preventScroll:true});if(p!==null)$(id).setSelectionRange(p,p)}}
 if(!($('pb').contains(a)&&/^(INPUT|SELECT)$/.test(a.tagName)))panel()}
// Une action : bouton bloqué pendant l'envoi, message clair en cas de refus
async function action(b,fn){const t=b?.textContent;if(b){b.disabled=true;b.textContent='Envoi…'}occupe++;
 try{await fn()}catch(e){toast(e.message);if(e.detail)montrerErreur(e)}finally{occupe--;if(b){b.disabled=false;b.textContent=t}}}

// Le détail technique, pour le présentateur seulement : le serveur ne l'envoie pas au client
function montrerErreur(e){$('dlg').setAttribute('aria-label','Détail de l’erreur');$('dlg').innerHTML=`<div class="inv"><h2>Détail de l’erreur</h2><p>${esc(e.message)}</p><pre class="err" tabindex="0">${esc(e.detail)}</pre><div class="acts"><button class="go" data-close>Fermer</button></div></div>`;if(!$('dlg').open)$('dlg').showModal()}

/* ---------- Écrans ---------- */
const etat=o=>o.partiel?'Livrée en partie':STEPS[o.st]??(o.etat||'État inconnu');
// Le statut coloré, au bout de la commande et au bout de chaque ligne
// Une livraison partielle se remplit à hauteur de ce qui est livré
const part=o=>o.part??(o.liv>0&&o.qty?Math.min(100,Math.round(o.liv/o.qty*100)):50);
const statut=o=>o.partiel?`<span class="st sp" style="--p:${part(o)}%">${etat(o)}</span>`:`<span class="st ${o.st===null?etat(o).length>20?'long':'':'s'+o.st}">${esc(etat(o))}</span>`;
const montant=o=>sylob()?o.total:cents(o.qty*o.price);
const quand=o=>!o.due?'Date de livraison à confirmer':`<b>${o.st>1?'Livrée':'Livraison prévue'} le ${fd(o.due)}</b>`;
const V={
 commandes(){
  return`${S.alerte?`<p class="alerte" role="status">${esc(S.alerte)}</p>`:''}<div class="top"><h1 tabindex="-1">Vos commandes</h1>${sylob()?'':'<a class="go" href="#nouvelle-commande">Passer une commande</a>'}</div>
  <div class="tools"><input id="q" type="search" aria-label="Rechercher une commande" placeholder="Numéro, référence ou pièce" value="${esc(S.draft.q)}">${choixTri('c')}</div>${puces()}<div id="list">${liste()}</div>`},
 commande(id){const o=cmd(id);if(!o)return V.commandes();if(sylob())return commandeSylob(o);const f=S.invoices.find(x=>x.oid===o.id);
  return`<p><a href="#commandes">Toutes les commandes</a></p><div class="top" style="margin-top:10px"><div><h1 tabindex="-1">${esc(o.des)}</h1><p>Commande ${o.id}, ${nb(o.qty)} pièces</p></div>${statut(o)}</div>
  <div class="cols"><section><h2>Détails</h2><dl class="num">${[['Votre référence d’achat',esc(o.po)],['Article',o.ref],['Quantité',nb(o.qty)],['Prix unitaire HT',eur(o.price)],['Total HT',eur(cents(o.qty*o.price))],[o.st>1?'Livrée le':'Livraison prévue',fc(o.due)]].map(([a,b])=>`<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>${f?`<p style="margin-top:16px"><button data-inv="${f.id}">Voir la facture ${f.id}</button></p>`:''}</section>
  <section><h2>Documents</h2><ul class="docs">${o.docs.map(d=>`<li>${esc(d[0])}<span>${DE[d[1]]||''}</span></li>`).join('')||'<li>Aucun document pour le moment.</li>'}</ul>
  <label class="drop" id="drop"><input type="file" id="file" multiple data-oid="${o.id}">Déposer un document<small>Plan, certificat, cahier des charges. Dans cette démo, seul le nom du fichier est transmis.</small></label></section></div>`},
 livraisons:()=>pageLivraisons(),
 factures(){if(sylob())return pageFactures();const d=S.invoices.filter(f=>!f.paid),l=S.invoices.filter(f=>S.filt.f==='toutes'||(S.filt.f==='payees')===f.paid);
  return`<div class="top"><div><h1 tabindex="-1">Vos factures</h1><p>${d.length?`${eur(cents(d.reduce((a,f)=>a+ttc(f),0)))} TTC à régler sur ${d.length} facture${d.length>1?'s':''}`:'Tout est réglé'}</p></div><select id="ff" aria-label="Filtrer les factures" style="width:auto">${[['toutes','Toutes'],['du','À régler'],['payees','Payées']].map(([v,t])=>`<option value="${v}" ${S.filt.f===v?'selected':''}>${t}</option>`).join('')}</select></div>
  <table class="stack num"><thead><tr><th>Facture</th><th>Commande</th><th>Date</th><th>Échéance</th><th class="r">Total TTC</th><th>État</th><th></th></tr></thead><tbody>${l.map(f=>`<tr class="${S.fresh==='f'+f.id?'fresh':''}"><td data-l="Facture"><b>${f.id}</b></td><td data-l="Commande"><a href="#commande-${f.oid}">${f.oid}</a></td><td data-l="Date">${fc(f.date)}</td><td data-l="Échéance">${fc(f.due)}</td><td data-l="Total TTC" class="r"><b>${eur(ttc(f))}</b></td><td data-l="État"><span class="st ${f.paid?'s2">Payée':f.due<today()?'non">Échue':'s1">À régler'}</span></td><td class="r"><button data-inv="${f.id}" aria-label="Ouvrir la facture ${f.id}">Ouvrir</button></td></tr>`).join('')}</tbody></table>`},
 chiffrages(){return`<div class="top"><div><h1 tabindex="-1">Vos chiffrages</h1><p>Envoyez un plan, recevez un prix, commandez d’un clic.</p></div><a class="go" href="#nouveau-chiffrage">Demander un prix</a></div>${S.quotes.map(q=>`<div class="quote ${S.fresh==='q'+q.id?'fresh':''}"><div><h3>${esc(q.title)}</h3><p class="sub">Demande ${q.id}, ${nb(q.qty)} pièces${q.mat?', '+esc(q.mat):''}. Souhaitée le ${fd(q.wish)}.</p>${q.docs.length?`<p class="sub">Joint : ${q.docs.map(esc).join(', ')}</p>`:''}</div><div class="num">${q.st==='etude'?'<b>À l’étude chez l’atelier</b>':`<div class="p">${eur(q.price)} HT la pièce</div><div class="sub">${eur(cents(q.price*q.qty))} HT au total</div>`}</div>${q.st==='chiffre'?`<button class="go" data-accept="${q.id}">Accepter et commander</button>`:q.st==='commande'?`<a href="#commande-${q.oid}">Voir la commande ${q.oid}</a>`:''}</div>`).join('')}`},
 'nouveau-chiffrage'(){const d=S.draft;return`<p><a href="#chiffrages">Tous les chiffrages</a></p><div class="top" style="margin-top:10px"><h1 tabindex="-1">Demander un prix</h1></div>
  <form class="f" id="fq"><label class="wide">Pièce à chiffrer<input id="cq-title" required maxlength="80" value="${esc(d['cq-title'])}" placeholder="Par exemple : flasque moteur"></label><label>Quantité<input id="cq-qty" type="number" min="1" max="1000000" step="1" required value="${esc(d['cq-qty'])}"></label><label>Matière<input id="cq-mat" maxlength="60" value="${esc(d['cq-mat'])}" placeholder="Par exemple : inox 316L"></label><label>Livraison souhaitée<input id="cq-wish" type="date" required min="${today()}" value="${esc(d['cq-wish']||ouvres(today(),30))}"></label><label>Plan ou modèle 3D<input id="cq-file" type="file" multiple><small>Dans cette démo, seul le nom du fichier est transmis.</small></label><div class="wide"><button class="go">Envoyer la demande</button></div></form>`},
 'nouvelle-commande'(){const d=S.draft;return`<div class="top"><div><h1 tabindex="-1">Passer une commande</h1><p>Vos articles habituels, aux prix convenus.</p></div></div>
  <form class="f" id="fc"><label class="wide">Article<select id="cc-ref">${S.catalogue.map(c=>`<option value="${c[0]}" ${d['cc-ref']===c[0]?'selected':''}>${c[1]} (${c[0]}), ${eur(c[2])} HT</option>`).join('')}</select></label><label>Quantité<input id="cc-qty" type="number" min="1" max="1000000" step="1" required value="${esc(d['cc-qty']??50)}"></label><label>Livraison souhaitée<input id="cc-wish" type="date" required min="${today()}" value="${esc(d['cc-wish']||ouvres(today(),20))}"></label><label class="wide">Votre référence d’achat<input id="cc-po" required maxlength="40" value="${esc(d['cc-po'])}" placeholder="Par exemple : 4500872010"></label><div class="wide total"><span>Total HT</span><b id="tot" class="num"></b></div><div class="wide"><button class="go">Envoyer la commande</button></div></form>`}
};
// Une commande Sylob peut avoir plusieurs lignes
const ou=(v,f)=>v===null||v===undefined||v===''?'':f(v);
// Quantité livrée, reste à livrer, puis le détail de chaque livraison
const livre=l=>`<div>${l.liv===null?(l.livs.length?'':'-'):`<b>${nb(l.liv)}</b>`}${l.partiel&&l.liv!==null&&l.qty!==null?` <span class="reste">reste ${nb(l.qty-l.liv)}</span>`:''}</div>`;
// Règlement d'une facture Sylob
const regle=f=>f.reg===2?'<span class="st s2">Réglée</span>':f.reg===null?`<span class="st">${esc(f.regTxt)||'Règlement inconnu'}</span>`:f.due&&f.due<today()?'<span class="st non">Échue</span>':f.reg===1?'<span class="st sp" style="--p:50%">Réglée en partie</span>':'<span class="st s1">À régler</span>';
const facturee=(x,mot='Facture ')=>!x.fac?'':x.fac.length?x.fac.map(id=>{const f=S.invoices.find(y=>y.id===id);return`<span class="fac">${mot}<a href="#factures" data-q="${esc(id)}">${esc(id)}</a> ${f?regle(f):''}</span>`}).join(''):'<span class="st">Non facturée</span>';
const suite=(l,n)=>l.livs?.length?`<tr class="suite"><td colspan="${n}"><ul>${l.livs.map(x=>`<li><span>Livraison ${x.num?`<a href="#livraisons" data-q="${esc(x.num)}">${esc(x.num)}</a>`:''}${x.date?' du '+fc(x.date):''}${x.qty===null?'':` : <b>${nb(x.qty)}</b>`}</span>${facturee(x)}</li>`).join('')}</ul></td></tr>`:'';
// Recherche partagée par les listes de livraisons et de factures
const cherche=(...v)=>{const q=(S.draft.ql||'').toLowerCase().trim();return!q||v.flat().join(' ').toLowerCase().includes(q)};
const barre=(nom,id,choix)=>`<div class="tools"><input id="ql" type="search" aria-label="Rechercher ${nom}" placeholder="${id==='fb'?'Numéro, commande ou article':'Numéro, commande ou livraison'}" value="${esc(S.draft.ql)}">${choixTri(id[1])}<select id="${id}" aria-label="Filtrer">${choix.map(([v,t])=>`<option value="${v}" ${(S.filt[id[1]]||'toutes')===v?'selected':''}>${t}</option>`).join('')}</select></div>`;
const alerte=()=>S.alerte?`<p class="alerte" role="status">${esc(S.alerte)}</p>`:'';
const liensCmd=l=>`<span>${l.map(c=>cmd(c)?`<a href="${lienCmd(c)}">${esc(c)}</a>`:esc(c)).join(', ')}</span>`;
const vide='<p class="empty">Rien ne correspond. Essayez un autre mot ou un autre filtre.</p>';
// Un bon de livraison peut couvrir plusieurs lignes et plusieurs commandes
function bons(){const m=new Map();for(const o of S.orders)for(const l of o.lignes||[])for(const x of l.livs||[]){if(!x.num)continue;
  const b=m.get(x.num)||m.set(x.num,{id:x.num,date:x.date,cdes:[],lignes:[]}).get(x.num);if(!b.cdes.includes(o.id))b.cdes.push(o.id);b.lignes.push({ref:l.ref,des:l.des,qty:x.qty,fac:x.fac})}
 return[...m.values()].map(b=>({...b,facs:[...new Set(b.lignes.flatMap(l=>l.fac||[]))],
   // 0 : non facturé, 1 : en partie, 2 : facturé, null : inconnu
   f:b.lignes.some(l=>!l.fac)?null:b.lignes.every(l=>l.fac.length)?2:b.lignes.some(l=>l.fac.length)?1:0})).sort((a,b)=>(b.date||'').localeCompare(a.date||'')||b.id.localeCompare(a.id,'fr',{numeric:true}))}
const titres=(q,l)=>l.filter(Boolean).map(([k,t,c])=>`<th class="${c||''}"${tri(q)[0]===k?` aria-sort="${tri(q)[1]>0?'ascending':'descending'}"`:''}>${entete(q,k,t)}</th>`).join('');
function pageLivraisons(){const t=bons(),n=t.filter(b=>b.f===0||b.f===1).length;
 return`${alerte()}<div class="top"><div><h1 tabindex="-1">Vos livraisons</h1><p>${nb(t.length)} bon${t.length>1?'s':''} de livraison${n?`, dont ${nb(n)} à facturer`:''}</p></div></div>${barre('une livraison','fb',[['toutes','Toutes'],['non','À facturer'],['oui','Facturées']])}<div id="zone">${listeBons()}</div>`}
function listeBons(){const l=trier('b',bons()).filter(b=>({non:b.f===0||b.f===1,oui:b.f===2}[S.filt.b]??true)&&cherche(b.id,b.cdes,b.facs,b.lignes.map(x=>x.ref+' '+x.des)));
 return l.length?`<table class="stack serre num"><thead><tr>${titres('b',[['id','Bon'],['date','Date'],['cdes','Commande'],['des','Articles livrés'],['fac','Facture','r']])}${avecDocs()?'<th>Documents</th>':''}</tr></thead><tbody>${l.map(b=>`<tr><td data-l="Bon"><b>${esc(b.id)}</b></td><td data-l="Date">${ou(b.date,fc)}</td><td data-l="Commande">${liensCmd(b.cdes)}</td><td data-l="Articles livrés"><div>${b.lignes.map(x=>`<div>${esc(x.des)}${x.qty===null?'':` <span class="qte">× ${nb(x.qty)}</span>`}</div>`).join('')}</div></td><td data-l="Facture" class="r"><div class="facs">${b.f===null?'':facturee({fac:b.facs},'')}${b.f===1?'<span class="st">Reste à facturer</span>':''}</div></td>${avecDocs()?`<td data-l="Documents">${celluleDocs('b',b.id)}</td>`:''}</tr>`).join('')}</tbody></table>`:vide}
function pageFactures(){const du=S.invoices.filter(f=>f.reg===0||f.reg===1),ech=du.filter(f=>f.due&&f.due<today()).length;
 return`${alerte()}<div class="top"><div><h1 tabindex="-1">Vos factures</h1><p>${du.length?`${nb(du.length)} facture${du.length>1?'s':''} à régler${ech?`, dont ${nb(ech)} échue${ech>1?'s':''}`:''}`:S.invoices.length?'Aucune facture en attente de règlement':''}</p></div></div>${barre('une facture','ff',[['toutes','Toutes'],['du','Non réglées'],['payees','Réglées']])}<div id="zone">${listeFactures()}</div>`}
function listeFactures(){const t=bons(),bl=id=>t.filter(b=>b.facs.includes(id)).map(b=>b.id),avecBl=t.length>0,a=k=>S.invoices.some(f=>f[k]!==null),
  l=trier('f',S.invoices.map(f=>({...f,bl:bl(f.id)}))).filter(f=>(S.filt.f==='toutes'||(S.filt.f==='payees'?f.reg===2:f.reg!==2))&&cherche(f.id,f.cdes,bl(f.id)));
 return l.length?`<table class="stack serre num"><thead><tr>${titres('f',[['id','Facture'],['date','Date'],['cdes','Commande'],avecBl&&['bl','Livraison'],['due','Échéance'],a('ht')&&['ht','Total HT','r'],a('ttc')&&['ttc','Total TTC','r'],['reg','Règlement','r']])}${avecDocs()?'<th>Documents</th>':''}</tr></thead><tbody>${l.map(f=>`<tr class="${S.fresh==='f'+f.id?'fresh':''}"><td data-l="Facture"><b>${esc(f.id)}</b></td><td data-l="Date">${ou(f.date,fc)}</td><td data-l="Commande">${liensCmd(f.cdes)}</td>${avecBl?`<td data-l="Livraison"><span>${bl(f.id).map(b=>`<a href="#livraisons" data-q="${esc(b)}">${esc(b)}</a>`).join(', ')}</span></td>`:''}<td data-l="Échéance">${ou(f.due,fc)}</td>${a('ht')?`<td data-l="Total HT" class="r">${ou(f.ht,eur)}</td>`:''}${a('ttc')?`<td data-l="Total TTC" class="r"><b>${ou(f.ttc,eur)}</b></td>`:''}<td data-l="Règlement" class="r">${regle(f)}</td>${avecDocs()?`<td data-l="Documents">${celluleDocs('f',f.id)}</td>`:''}</tr>`).join('')}</tbody></table>`:S.invoices.length?vide:'<p class="empty">Aucune facture à afficher.</p>'}
// Écrans disponibles : avec Sylob, selon les requêtes paramétrées ; les bons n'existent qu'avec Sylob
const dispo=h=>sylob()?h==='commandes'||h==='factures'&&S.factures||h==='livraisons'&&bons().length>0:h!=='livraisons';
// Documents : ceux de la commande, puis de ses livraisons et de ses factures
const docsDe=(t,id)=>S.docs?.[t]?.[id]||[];
const doc=d=>S.telecharger?`<button class="doc" data-doc="${esc(d.f)}" title="Télécharger ${esc(d.nom)}">${ICO.doc}<span>${esc(d.nom)}</span></button>`:`<span class="doc"><span>${esc(d.nom)}</span></span>`;
const celluleDocs=(t,id)=>`<div class="docsc">${docsDe(t,id).map(doc).join('')}</div>`;
// La liste des commandes reste condensée : au-delà de 4 documents, 3 sont montrés et la suite est dans le détail
const docsCommande=o=>{const l=docsDe('c',o.id),n=l.length>4?3:l.length;return n?`<div class="docsc">${l.slice(0,n).map(doc).join('')}${l.length>n?`<a href="${lienCmd(o.id)}">et ${l.length-n} autres</a>`:''}</div>`:''};
// Les trois listes montrent la colonne ensemble, même si l'une d'elles n'a encore aucun document
const avecDocs=()=>['c','b','f'].some(t=>Object.keys(S.docs?.[t]||{}).length>0);
function documents(o){if(!S.docs&&!S.deposer)return'';
 const bl=[...new Set(o.lignes.flatMap(l=>(l.livs||[]).map(x=>x.num)))].filter(Boolean),fa=S.invoices.filter(f=>f.cdes?.includes(o.id)).map(f=>f.id);
 const l=[...docsDe('c',o.id).map(d=>[d,'Commande']),...bl.flatMap(b=>docsDe('b',b).map(d=>[d,'Livraison '+b])),...fa.flatMap(f=>docsDe('f',f).map(d=>[d,'Facture '+f]))];
 return`<section class="com"><h2>Documents</h2>${l.length?`<ul class="docs">${l.map(([d,q])=>`<li>${doc(d)}<span>${esc([q,d.nature,d.date&&fc(d.date)].filter(Boolean).join(', '))}</span></li>`).join('')}</ul>`:'<p class="sub">Aucun document pour le moment.</p>'}${S.deposer?`<label class="drop" id="drop"><input type="file" id="file" multiple data-oid="${esc(o.id)}"><b id="depot">Déposer un document</b><small>Plan, certificat, cahier des charges. 10 Mo au plus. Il est envoyé aussitôt à l’entreprise.</small></label>`:''}</section>`}
async function telechargerDoc(f){const r=await fetch('/api/documents/'+encodeURIComponent(f)).catch(()=>{throw new Error('Pas de connexion. Vérifiez le réseau, puis réessayez.')});if(r.status===401)return location.reload();
 if(!r.ok){const d=await r.json().catch(()=>({}));throw Object.assign(new Error(d.erreur||'Le document n’a pas pu être téléchargé.'),{detail:d.detail})}
 const a=document.createElement('a');a.href=URL.createObjectURL(await r.blob());a.download=decodeURIComponent((r.headers.get('content-disposition')||'').split("''")[1]||'document');a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3e4);toast(`${a.download} téléchargé.`)}
// Un fichier à la fois ; ceux déjà passés restent déposés si un suivant est refusé
async function deposerSylob(files,oid){const faits=[];let refus='',detail='';
 for(const f of files){const t=$('depot');if(t)t.textContent=`Envoi de ${f.name}…`;
  try{if(f.size>10485760)throw new Error('Le fichier dépasse 10 Mo.');
   const r=await fetch(`/api/commandes/${encodeURIComponent(oid)}/documents`,{method:'POST',headers:{'content-type':'application/octet-stream','x-nom':encodeURIComponent(f.name)},body:f}).catch(()=>{throw new Error('Envoi interrompu. Vérifiez le réseau.')});
   if(r.status===401)return location.reload();const d=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(d.erreur||'Une erreur est survenue.'),{detail:d.detail});recevoir(d);faits.push(d.resultat)}
  catch(e){refus+=`${f.name} : ${e.message} `;detail||=e.detail||''}}
 vue();panel();if(refus)throw Object.assign(new Error(refus+(faits.length?`Déposé : ${faits.join(', ')}.`:'')),{detail});toast(faits.length>1?`${faits.length} documents déposés dans Sylob.`:`${faits[0]} déposé dans Sylob.`)}
const commandeSylob=o=>{const suivi=o.lignes.some(l=>l.liv>0||l.livs?.length);return`<p><a href="#commandes">Toutes les commandes</a></p><div class="top" style="margin-top:10px"><div><h1 tabindex="-1">Commande ${esc(o.id)}</h1><p>${quand(o)}${o.po?`<br>Votre référence d’achat : ${esc(o.po)}`:''}</p></div>${statut(o)}</div>
  <table class="stack num"><thead><tr><th>Article</th><th>Désignation</th><th class="r">Quantité</th>${suivi?'<th class="r">Livré</th>':''}<th class="r">Prix unitaire HT</th><th>Prévue le</th><th class="r">Statut</th></tr></thead><tbody>${o.lignes.map(l=>`<tr><td data-l="Article"><b>${esc(l.ref)}</b></td><td data-l="Désignation">${esc(l.des)}</td><td data-l="Quantité" class="r">${ou(l.qty,nb)}</td>${suivi?`<td data-l="Livré" class="r livre">${livre(l)}</td>`:''}<td data-l="Prix unitaire HT" class="r">${ou(l.price,eur)}</td><td data-l="Prévue le">${ou(l.due,fc)}</td><td data-l="Statut" class="r">${statut(l)}</td></tr>${suite(l,suivi?7:6)}`).join('')}</tbody></table>
  ${o.total===null?'':`<p class="total" style="margin-top:20px"><span>Total HT</span><b class="num">${eur(o.total)}</b></p>`}${commentaire(o)}${documents(o)}`};
// Commentaire général : visible si la requête le donne, modifiable jusqu'à la livraison si l'action est paramétrée
const COM_MAX=2000;
const libre=o=>S.ecriture&&o.com!==null&&o.com!==undefined&&(o.st===0||o.st===1);
const saisieCom=(o,n)=>{const d=S.draft.com;return`<form id="fcom">${o.com!==d.avant?`<div class="alerte"><b>Ce commentaire a changé pendant votre saisie.</b> Texte actuel :<p class="txt">${esc(o.com)||'(vide)'}</p>Enregistrer le remplacera par le vôtre.</div>`:''}<label for="com">Votre commentaire pour la commande ${esc(o.id)}</label><textarea id="com" rows="${n}" maxlength="${COM_MAX}">${esc(d.txt)}</textarea><p class="sub">Il sera enregistré dans la commande et lu par l’entreprise.</p><div class="acts"><button class="go">Enregistrer</button><button type="button" id="com-non">Annuler</button></div></form>`};
const saisie=o=>libre(o)&&S.draft.com?.id===o.id;
const commentaire=o=>saisie(o)?`<section class="com"><h2>Commentaire</h2>${saisieCom(o,4)}</section>`:o.com||libre(o)?`<section class="com"><h2>Commentaire</h2>${o.com?`<p class="txt">${esc(o.com)}</p>`:'<p class="sub">Aucun commentaire pour le moment.</p>'}${libre(o)?`<button id="com-ouvrir" data-com="${esc(o.id)}">${o.com?'Modifier le commentaire':'Ajouter un commentaire'}</button>`:''}</section>`:'';
// Dans la liste : une colonne sur grand écran ; ailleurs, un bouton et une ligne dessous s'il y a un texte
const ICO={doc:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v8M4.5 7L8 10.5 11.5 7M2.5 13.5h11"/></svg>',mod:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14l.8-3.4 8.3-8.3a1.2 1.2 0 0 1 1.7 0l.9.9a1.2 1.2 0 0 1 0 1.7l-8.3 8.3z"/></svg>',plus:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>'};
const celluleCom=o=>{const t=o.com?`<span class="ctx">${esc(o.com)}</span>`:'';
 return libre(o)?`<button class="co${o.com?'':' vide'}" id="com-l-${esc(o.id)}" data-com="${esc(o.id)}" title="${esc(o.com||'Ajouter un commentaire')}" aria-label="${o.com?'Modifier':'Ajouter'} le commentaire de la commande ${esc(o.id)}${o.com?' : '+esc(o.com):''}">${ICO[o.com?'mod':'plus']}${t||'<span class="ctx">Ajouter</span>'}</button>`:`<span class="co" title="${esc(o.com)}">${t}</span>`};
const focusCom=id=>($('com-ouvrir')||$('com-l-'+id))?.focus({preventScroll:true});
function ouvrirCom(id){const d=S.draft.com,av=d&&d.id!==id&&d.txt!==d.avant&&cmd(d.id);
 // Une saisie non enregistrée ailleurs n'est jamais jetée en silence
 if(av&&libre(av)){toast(`Enregistrez ou annulez d’abord le commentaire de la commande ${av.id}.`);if(!$('com'))go('commande-'+encodeURIComponent(av.id));return $('com')?.focus()}
 const o=cmd(id);S.draft.com={id:o.id,avant:o.com,txt:o.com};vue();$('com').focus()}
// Compteurs par statut, qui servent aussi de filtre
const COUL=['var(--blue)','var(--yellow)','var(--turquoise)','var(--ink)'];
const cle=o=>o.partiel?'p':String(o.st);
const puces=()=>{const n=v=>S.orders.filter(o=>v==='toutes'||cle(o)===v).length,si=(v,t)=>n(v)||S.filt.o===v?[[v,t]]:[];
 return`<div class="puces" id="puces" role="group" aria-label="Filtrer par statut">${[['toutes','Toutes'],...STEPS.slice(0,2).map((s,i)=>[String(i),s]),...si('p','Livrée en partie'),...STEPS.slice(2).map((s,i)=>[String(i+2),s]),...si('null','Autre')].map(([v,t])=>`<button id="fo-${v}" data-fo="${v}" aria-pressed="${S.filt.o===v}" ${v==='toutes'?'':`style="--c:${v==='p'?'linear-gradient(90deg,var(--turquoise) 50%,#bdeae8 50%)':COUL[v]||'#8492a8'}"`}>${t} <b class="num">${n(v)}</b></button>`).join('')}</div>`};
/* ---------- Tri des listes ---------- */
// Pour chaque liste : la valeur de chaque colonne. Par défaut, du plus récent au plus ancien.
const rang=o=>o.st===null?null:o.partiel?1.5:o.st;
const TRIS={
 c:{cree:o=>o.cree,id:o=>String(o.id),des:o=>o.des,po:o=>o.po,due:o=>o.due,montant,statut:rang,com:o=>o.com},
 b:{date:b=>b.date,id:b=>b.id,cdes:b=>b.cdes[0],des:b=>b.lignes[0].des,fac:b=>b.f},
 f:{date:f=>f.date,id:f=>f.id,cdes:f=>f.cdes[0],bl:f=>f.bl?.[0],due:f=>f.due,ht:f=>f.ht,ttc:f=>f.ttc,reg:f=>f.reg}};
const CHOIX={
 c:[['cree:-1','Plus récentes'],['cree:1','Plus anciennes'],['due:1','Livraison la plus proche'],['montant:-1','Montant décroissant'],['statut:1','Statut']],
 b:[['date:-1','Plus récentes'],['date:1','Plus anciennes'],['cdes:1','Commande'],['fac:1','À facturer d’abord']],
 f:[['date:-1','Plus récentes'],['date:1','Plus anciennes'],['due:1','Échéance la plus proche'],['reg:1','À régler d’abord']]};
const tri=q=>{const [k,s]=(S.tri[q]||'').split(':');return k in TRIS[q]?[k,+s]:[Object.keys(TRIS[q])[0],-1]};
// Les valeurs absentes restent en fin de liste, quel que soit le sens
function trier(q,l){const [k,s]=tri(q),v=TRIS[q][k],vide=x=>x===null||x===undefined||x==='',cmp=(x,y)=>typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),'fr',{numeric:true});
 return[...l].sort((a,b)=>{const x=v(a),y=v(b);return vide(x)||vide(y)?vide(x)-vide(y)||cmp(b.id,a.id):s*cmp(x,y)||cmp(b.id,a.id)})}
const entete=(q,k,t)=>{const [c,s]=tri(q),on=c===k;return`<button class="th" id="tri-${q}-${k}" data-tri="${q}:${k}" title="Trier par ${t.toLowerCase()}"${on?` aria-label="${t}, tri ${s>0?'croissant':'décroissant'}"`:''}>${t}<i aria-hidden="true">${on?s>0?'▲':'▼':''}</i></button>`};
const choixTri=q=>{const v=tri(q).join(':'),l=CHOIX[q];return`<select class="tri" id="tri-${q}" aria-label="Trier">${(l.some(x=>x[0]===v)?l:[[v,'Autre tri'],...l]).map(([x,t])=>`<option value="${x}" ${x===v?'selected':''}>${t}</option>`).join('')}</select>`};
function changerTri(q,v,foc){S.tri[q]=v;save();vue();$(foc)?.focus({preventScroll:true})}
function liste(){const q=(S.draft.q||'').toLowerCase().trim();
 const l=trier('c',S.orders).filter(o=>S.filt.o==='toutes'||S.filt.o===cle(o)).filter(o=>!q||[o.id,o.po,o.ref,o.des,o.com].join(' ').toLowerCase().includes(q));
 const avec=S.orders.some(o=>o.com!==null&&o.com!==undefined);
 return l.length?`<div class="liste num${avec?' aveccom':''}${avecDocs()?' avecdocs':''}${S.orders.some(o=>o.po)?'':' sansref'}${S.orders.some(o=>o.cree)?'':' sanscree'}"><div class="entete">${[['id','Commande',''],['des','Désignation',''],avec&&['com','Commentaire','co'],['po','Réf. achat','po'],['cree','Créée le','cr'],['due','Livraison',''],['montant','Total HT','m'],['statut','Statut','e']].filter(Boolean).map(([k,t,c])=>`<span class="${c}">${entete('c',k,t)}</span>`).join('')}${avecDocs()?'<span class="dc">Documents</span>':''}</div>${l.map(o=>`<div class="order ${S.fresh==='o'+o.id?'fresh':''}"><a class="n" href="${lienCmd(o.id)}">${esc(o.id)}</a><span class="t" title="${esc(o.des)}">${esc(o.des)}${ou(o.qty,q=>` <em>× ${nb(q)}</em>`)}</span>${avec?celluleCom(o):''}<span class="po">${esc(o.po||'')}</span><span class="cr">${ou(o.cree,fc)}</span><span class="l">${ou(o.due,fc)}</span><span class="m">${ou(montant(o),eur)}</span><span class="e">${statut(o)}</span>${avecDocs()?`<span class="dc">${docsCommande(o)}</span>`:''}${avec&&o.com?`<span class="ct">${esc(o.com)}</span>`:''}</div>${saisie(o)?`<div class="com enliste">${saisieCom(o,3)}</div>`:''}`).join('')}</div>`:'<p class="empty">Aucune commande ne correspond. Essayez un autre mot ou le filtre « Toutes ».</p>'}
const total=()=>{if($('tot')){const n=+$('cc-qty').value||0;$('tot').textContent=eur(cents(n*art($('cc-ref').value)[2]))}};
const lieu=()=>{const h=location.hash.slice(1),m=h.match(/^commande-(.+)$/);let id;try{id=m&&decodeURIComponent(m[1])}catch{}
 return id&&cmd(id)?['commande',id]:V[h]&&h!=='commande'&&dispo(h)?[h]:['commandes']};
function vue(){const [n,a]=lieu();$('main').innerHTML=V[n](a)+`<footer>${sylob()?'Démonstration. Données lues dans Sylob'+(S.ecriture||S.deposer?'.':', en lecture seule.'):'Démonstration. Entreprises, commandes et montants sont fictifs.'}</footer>`;
 const cur={commande:'commandes','nouveau-chiffrage':'chiffrages'}[n]||n;document.querySelectorAll('nav a').forEach(x=>{x.hidden=!dispo(x.hash.slice(1));x.hash==='#'+cur?x.setAttribute('aria-current','page'):x.removeAttribute('aria-current')});
 $('brand').textContent=S.names.co;$('who').textContent=sylob()?S.names.cl:'Claire Dumont, achats '+S.names.cl;$('source').textContent=(sylob()?S.ecriture||S.deposer?`Commandes lues dans Sylob. Le client peut y ${[S.ecriture&&'modifier le commentaire',S.deposer&&'déposer des documents'].filter(Boolean).join(' et ')}.`:'Commandes lues dans Sylob, sans rien y modifier.':'ERP simulé : les écrans utilisent des données fictives.')+` Version ${VERSION}.`;$('erpname').textContent='Côté '+S.names.erp;total();save()}
const LIT={commandes:()=>['Le portail lit la liste des commandes du client.','GET /commandes?client='+encodeURIComponent(S.names.cl),{nombre:S.orders.length}],
 commande:a=>{const o=cmd(a);return[`Le portail lit l’état de la commande ${a}.`,'GET /commandes/'+a,{numero:o.id,etat:etat(o),date_livraison:o.due}]},
 factures:()=>['Le portail lit les factures du client.','GET /factures?client='+encodeURIComponent(S.names.cl),{nombre:S.invoices.length}],
 chiffrages:()=>['Le portail lit les demandes de chiffrage.','GET /chiffrages?client='+encodeURIComponent(S.names.cl),{nombre:S.quotes.length}],
 'nouvelle-commande':()=>['Le portail lit les articles et les prix convenus.','GET /articles?client='+encodeURIComponent(S.names.cl),{nombre:S.catalogue.length}]};
function aller(){const [n,a]=lieu();if(sylob()&&n==='factures')lu('Le portail affiche les factures lues dans Sylob.','GET /rest/query/{requête des factures}/resultat',{nombre:S.invoices.length});else if(sylob()&&n==='livraisons')lu('Le portail affiche les livraisons lues dans Sylob.','GET /rest/query/{requête des livraisons}/resultat',{nombre:bons().length});else if(sylob())lu(n==='commande'?`Le portail affiche la commande ${a}, lue dans Sylob.`:'Le portail affiche les commandes lues dans Sylob.','GET /rest/query/{requête des commandes}/resultat',n==='commande'?cmd(a):{nombre:S.orders.length});else if(LIT[n])lu(...LIT[n](a));if(n==='commandes'&&S.lus.length>1||n==='commande')S.vus[1]=1;if(n==='commande'&&a==='24117')S.vus[2]=1;journal();S.fresh=null;vue();if(S.tab==='sc')panel();scrollTo(0,0);document.querySelector('main h1').focus({preventScroll:true})}
const go=h=>{if(location.hash==='#'+h)aller();else location.hash=h};

/* ---------- Volet ERP ---------- */
const SENS={lit:'Lecture',ecrit:'Écriture',recoit:'Mise à jour reçue'},FL={lit:'ERP vers portail',ecrit:'Portail vers ERP',recoit:'ERP vers portail'};
const SC=[
 [1,'Où en est ma commande ?','Montrer la liste : saisie, en production, livrée ou facturée.','« Votre client n’appelle plus : il voit l’état de sa commande, tel qu’il est dans l’ERP. »','Ouvrir les commandes','commandes'],
 [2,'Tout le dossier au même endroit','Ouvrir la commande 24117 : état, date, prix et documents.','« Tout vient de l’ERP. Personne ne l’a ressaisi. »','Ouvrir la 24117','commande-24117'],
 [3,'L’ERP avance, le client le voit','Dans « Agir », déclarer la 24117 livrée.','« Un changement d’état dans l’ERP, et l’écran du client suit. » Montrez-le sur un téléphone.','Agir dans l’ERP','@act'],
 [4,'Un plan déposé au bon endroit','Sur la commande, déposer un fichier.','« Le document est rattaché à la commande, pas perdu dans une boîte mail. »','Ouvrir la 24117','commande-24117'],
 [5,'La facture en libre-service','Facturer la 24117 dans « Agir », puis télécharger le PDF.','« Combien de duplicatas envoyez-vous chaque mois ? »','Ouvrir les factures','factures'],
 [6,'Du plan au prix, du prix à la commande','Demander un prix, le chiffrer dans « Agir », puis l’accepter côté client.','« Trois échanges, aucune ressaisie. »','Demander un prix','nouveau-chiffrage'],
 [7,'Une commande qui arrive seule','Passer une commande, puis la lancer en production dans « Agir ».','« Elle est déjà dans votre ERP, il reste à la lancer. »','Passer une commande','nouvelle-commande']];
const SCS=[
 [1,'Où en est ma commande ?','Montrer la liste : ce sont les commandes de votre base Sylob.','« Votre client n’appelle plus : il voit l’état de sa commande, tel qu’il est dans l’ERP. »','Ouvrir les commandes','commandes'],
 [8,'L’ERP avance, le client le voit','Modifier une commande dans Sylob. L’écran suit en 10 à 15 secondes.','« Je n’ai rien touché dans le portail. »','Ouvrir les commandes','commandes']];
const SCE=[9,'Le client écrit dans l’ERP','Ouvrir une commande non livrée, ajouter un commentaire, puis l’ouvrir dans Sylob.','« Sa consigne est dans la commande, pas dans une boîte mail. »','Ouvrir les commandes','commandes'];
const SCD=[10,'Un plan déposé au bon endroit','Ouvrir une commande, déposer un fichier, puis l’ouvrir dans Sylob.','« Le document est rattaché à la commande, pas perdu dans une boîte mail. »','Ouvrir les commandes','commandes'];
function panel(){if(S.role!=='erp')return;const on=S.open??wide();$('toggle').hidden=false;$('app').classList.toggle('open',on);$('toggle').textContent=on?'Masquer l’ERP':'Voir l’ERP';$('toggle').setAttribute('aria-expanded',on);
 document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.tab===S.tab));
 if(S.tab==='log')$('pb').innerHTML=S.log.length?`<ul class="log">${S.log.map(l=>`<li><div class="h"><b>${SENS[l.sens]}</b><span class="num">${l.h}</span></div><div>${esc(l.txt)}</div><details><summary>${FL[l.sens]}, exemple technique</summary><pre>${esc(l.req+'\n'+JSON.stringify(l.data,null,2))}</pre></details></li>`).join('')}</ul>`:'<p>Naviguez dans le portail : chaque échange s’affiche ici.</p>';
 if(S.tab==='sc')$('pb').innerHTML=`<ol class="sc">${(sylob()?[...SCS,...S.ecriture?[SCE]:[],...S.deposer?[SCD]:[]]:SC).map(s=>`<li class="${S.sc[s[0]]?'ok':''}"><h3>${s[1]}</h3><p>${s[2]}</p><p class="say">À dire : ${s[3]}</p><button data-go="${s[5]}">${s[4]}</button></li>`).join('')}</ol>
  <form id="fn"><h3>Adapter à votre prospect</h3><label>Entreprise<input id="n-co" maxlength="40" value="${esc(S.names.co)}"></label><label>Son client<input id="n-cl" maxlength="40" value="${esc(S.names.cl)}"></label><label>Nom de l’ERP<input id="n-erp" maxlength="30" value="${esc(S.names.erp)}"></label><button class="go">Appliquer</button><button type="button" id="reset">Remettre la démo à zéro</button><p class="sim">La remise à zéro vaut pour tous les appareils. Les données repartent aussi à neuf chaque jour, avec des dates à jour. Les noms sont conservés.</p></form>`;
 if(S.tab==='lien'){$('pb').innerHTML=pageLiaison();if(on&&!S.usages&&!S.catErr)lireUsages()}
 if(S.tab==='act'&&sylob())$('pb').innerHTML='<p>Agissez directement dans Sylob : l’écran du client suit en 10 à 15 secondes.</p>';
 else if(S.tab==='act'){const l=S.orders.filter(o=>o.st<3);let o=l.find(x=>x.id===S.erpo)||l[0];const w=S.quotes.filter(q=>q.st==='etude');if(o)S.erpo=o.id;
  $('pb').innerHTML=`<p class="sim" style="margin:0 0 14px">Jouez le rôle de l’entreprise. Le portail se met à jour aussitôt, sur tous les appareils ouverts.</p>${o?`<label>Commande<select id="e-o">${l.map(x=>`<option value="${x.id}" ${x===o?'selected':''}>${x.id}, ${esc(x.des)}</option>`).join('')}</select></label><p style="margin:12px 0">${etat(o)}, ${o.st>1?'livrée le':'livraison prévue le'} ${fc(o.due)}</p>
  <button class="go" id="e-next">${['Lancer en production','Déclarer livrée','Facturer'][o.st]}</button>
  ${o.st<2?`<form id="fd"><h3>Changer la date de livraison</h3><label>Nouvelle date<input id="e-d" type="date" required min="${today()}" value="${esc(S.draft['e-d']||o.due)}"></label><button>Enregistrer la date</button></form>`:''}`:'<p>Toutes les commandes sont facturées.</p>'}
  ${w.map(q=>`<form data-price="${q.id}"><h3>Chiffrer la demande ${q.id}</h3><p>${esc(q.title)}, ${nb(q.qty)} pièces</p><label>Prix unitaire HT, en euros<input id="p-${q.id}" type="number" min="0.01" max="1000000" step="0.01" required value="${esc(S.draft['p-'+q.id])}"></label><button>Envoyer le prix au client</button></form>`).join('')}`}
 save()}
// Après une action côté ERP, montre l'effet côté client
function montrer(fresh,msg,cible){S.fresh=fresh;if(!wide())S.open=false;const [n]=lieu();
 if(n!==cible&&n!=='commande'){location.hash=cible;setTimeout(()=>{S.fresh=fresh;vue()},60)}else vue();
 panel();toast(msg)}

/* ---------- Facture ---------- */
const lignes=f=>[['Total HT',ht(f)],['TVA 20 %',tva(f)],['Total TTC',ttc(f)]];
function ouvrir(id){const f=S.invoices.find(x=>x.id===+id);lu(`Le portail lit la facture ${f.id}.`,'GET /factures/'+f.id,{numero:f.id,total_ttc:ttc(f),devise:'EUR'});
 $('dlg').setAttribute('aria-label','Facture');$('dlg').innerHTML=`<div class="inv"><div class="ohead"><div><h2>Facture ${f.id}</h2><p class="sub">${esc(S.names.co)} pour ${esc(S.names.cl)}</p></div><div class="d num">Émise le ${fc(f.date)}<br>Échéance le ${fc(f.due)}</div></div><p><b>${esc(f.des)}</b> (${f.ref})</p><p class="sub num">${nb(f.qty)} pièces à ${eur(f.price)} HT. Commande ${f.oid}, achat ${esc(f.po)}.</p><dl class="num">${lignes(f).map(([a,b])=>`<div><dt>${a}</dt><dd>${eur(b)}</dd></div>`).join('')}</dl><div class="acts"><button class="go" data-pdf="${f.id}">Télécharger le PDF</button><button data-close>Fermer</button></div></div>`;if(!$('dlg').open)$('dlg').showModal()}
function pdf(f){// PDF d'une page, écrit à la main pour ne dépendre d'aucune bibliothèque
 const T=s=>String(s).replace(/[\u202f\u00a0]/g,' ').replace(/’/g,"'").replace(/€/g,'\x80').replace(/[^\x00-\xff]/g,'?').replace(/[\\()]/g,'\\$&');
 const w=(s,z)=>[...T(s)].reduce((a,c)=>a+(/[ ,.]/.test(c)?.278:.556),0)*z,o=[];
 const t=(x,y,s,z=11,b=0)=>o.push(`BT /F${b?2:1} ${z} Tf ${x} ${y} Td (${T(s)}) Tj ET`),r=(x,y,s,z=11,b=0)=>t((x-w(s,z)).toFixed(1),y,s,z,b),l=y=>o.push(`0.7 G 50 ${y} m 545 ${y} l S`);
 t(50,780,S.names.co,20,1);t(50,740,'Facture '+f.id,16,1);t(50,718,'Client : '+S.names.cl);t(50,702,'Commande '+f.oid+', référence d’achat '+f.po);t(50,686,'Émise le '+fc(f.date)+', échéance le '+fc(f.due));
 l(655);t(50,638,'Désignation',10,1);t(300,638,'Quantité',10,1);t(385,638,'Prix HT',10,1);t(490,638,'Total HT',10,1);l(628);
 t(50,608,f.des+' ('+f.ref+')');r(345,608,nb(f.qty));r(425,608,eur(f.price));r(545,608,eur(ht(f)));l(592);
 lignes(f).forEach(([a,b],i)=>{t(385,568-i*20,a,11,i>1);r(545,568-i*20,eur(b),11,i>1)});t(50,60,'Document de démonstration, sans valeur comptable. Données fictives.',9);
 const c=o.join('\n'),ob=['<</Type/Catalog/Pages 2 0 R>>','<</Type/Pages/Kids[3 0 R]/Count 1>>','<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R/F2 6 0 R>>>>>>',`<</Length ${c.length}>>\nstream\n${c}\nendstream`,...['Helvetica','Helvetica-Bold'].map(n=>`<</Type/Font/Subtype/Type1/BaseFont/${n}/Encoding/WinAnsiEncoding>>`)];
 let s='%'+'PDF-1.4\n';const at=ob.map((b,i)=>{const p=s.length;s+=`${i+1} 0 obj\n${b}\nendobj\n`;return p}),x=s.length;
 s+=`xref\n0 7\n0000000000 65535 f \n${at.map(a=>String(a).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<</Size 7/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
 return new Blob([Uint8Array.from(s,c=>c.charCodeAt(0))],{type:'application/pdf'})}
function telecharger(id){const f=S.invoices.find(x=>x.id===+id),a=document.createElement('a');a.href=URL.createObjectURL(pdf(f));a.download=`facture-${f.id}.pdf`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);S.vus[5]=1;journal();save();panel()}

/* ---------- Test de liaison avec Sylob ---------- */
const liaison=d=>{if(!d)return'';if(d.reglages)return`<h3>Réglages à ajouter dans Cloudflare</h3><ul>${d.reglages.map(x=>`<li>${esc(x)}</li>`).join('')}</ul><h3>Réglages Sylob vus par l’application</h3>${d.vus.length?`<ul>${d.vus.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:'<p>Aucun. S’ils sont déjà saisis, vérifiez qu’ils sont dans Settings, Variables and Secrets, et non dans la section Builds.</p>'}`;
 if(d.acces)return`<h3>Connexion refusée</h3><p>${esc(d.acces)}</p>`;
 return'<p>Connexion acceptée.</p>'+Object.entries(d.tests).map(([n,t])=>`<h3>Requête des ${n}</h3>${t.absente?'<p>Pas encore paramétrée. Ce n’est pas bloquant.</p>':t.erreur?`<p>${esc(t.erreur)}</p>`:`<p>${nb(t.nombre)}${t.suite?' premières':''} ligne${t.nombre>1?'s':''} reçue${t.nombre>1?'s':''}.</p>${t.nombre?`<p>${t.manquantes.length?'Colonnes manquantes : '+t.manquantes.map(esc).join(', '):'Toutes les colonnes attendues sont là.'}</p>${t.documents?`<p>Colonnes utilisées : ${t.utilisees.map(esc).join(', ')||'aucune'}.</p><p>${t.documents.rattaches?`Lien trouvé par ${t.documents.liens.map(esc).join(', ')} : ${nb(t.documents.c)} sur les commandes, ${nb(t.documents.b)} sur les livraisons, ${nb(t.documents.f)} sur les factures.`:'<b>Aucun document rattaché</b> : aucune valeur ne correspond aux identifiants des commandes, livraisons et factures lues.'}</p><p>Identifiants reconnus : ${[['c','commandes'],['b','livraisons'],['f','factures']].map(([k,n])=>`${n} par ${t.documents.colonnes[k].map(esc).join(', ')||'<b>aucune colonne</b>'}`).join(' ; ')}.</p>${t.documents.perdus?`<p><b>${nb(t.documents.perdus)} document${t.documents.perdus>1?'s':''} sans pièce affichée</b>, par exemple :</p><pre>${esc(JSON.stringify(t.documents.perdu,null,2))}</pre>`:''}`:t.utilisees?`<p>Colonnes utilisées : ${t.utilisees.map(esc).join(', ')||'aucune'}.</p><p>${t.lien?`<b>Lien impossible</b> : il manque ${esc(t.lien)}.`:`${nb(t.rattachees)} ligne${t.rattachees>1?'s':''} rattachée${t.rattachees>1?'s':''} à une ${t.a} lue dans Sylob.`}</p>${t.reglements?`<p>Montants : ${t.somme?'additionnés ligne par ligne':'total de la facture, répété sur chaque ligne'}.</p>${t.reglements.length?`<p>Règlements trouvés, et affichage :</p><ul>${t.reglements.map(([v,s])=>`<li>${esc(v)||'(vide)'} : ${s===null?'<b>non reconnu</b>, affiché tel quel':['À régler','Réglée en partie','Réglée'][s]}</li>`).join('')}</ul>`:''}`:''}`:''}${t.etats?.length?`<p>États trouvés, et étape affichée au client :</p><ul>${t.etats.map(([e,s])=>`<li>${esc(e)} : ${s===null?'<b>non reconnu</b>, affiché tel quel':s==='p'?'Livrée en partie':STEPS[s]}</li>`).join('')}</ul>`:''}<details><summary>Première ligne reçue</summary><pre>${esc(JSON.stringify(t.exemple,null,2))}</pre></details>`:'<p>La requête ne renvoie rien : vérifiez ses critères.</p>'}`}`).join('')+ecriture(d.ecriture)+fichiers(d.fichiers)};
const fichiers=t=>{if(!t)return'';const e=x=>`<p>${esc(x.erreur)}</p>`;
 return`<h3>Téléchargement des documents</h3>${!t.telecharger?'<p>Pas activé : choisissez l’action ci-dessus.</p>':t.telecharger.erreur?e(t.telecharger):'<p>Action reconnue.</p>'}<h3>Dépôt de documents</h3>${!t.televerser?'<p>Pas activé : choisissez l’action ci-dessus.</p>':t.televerser.erreur?e(t.televerser):`<p>Action reconnue, sur ${esc(t.televerser.entite)}.</p><p>${t.televerser.id?`Commande désignée par la colonne ${esc(t.televerser.id)}.`:'<b>Dépôt impossible</b> : il manque l’identifiant de la commande dans la requête des commandes.'}</p>`}${t.historique.length?`<details><summary>Derniers dépôts</summary><ul>${t.historique.map(h=>`<li>${new Date(h.quand).toLocaleString('fr-FR')}, commande ${esc(h.commande)}, ${h.role==='erp'?'code présentateur':'code invité'} : ${esc(h.nom)}, ${nb(Math.ceil(h.taille/1024))} Ko, ${esc(h.resultat)}</li>`).join('')}</ul></details>`:''}`};
const ecriture=t=>{if(!t)return'';if(t.absente)return'<h3>Écriture du commentaire</h3><p>Pas activée. Choisissez l’action ci-dessus pour permettre au client de modifier le commentaire d’une commande.</p>';
 return`<h3>Écriture du commentaire</h3>${t.erreur?`<p>${esc(t.erreur)}</p>`:`<p>Action reconnue. Champ modifié : ${esc(t.titre)} (${esc(t.cle)}), sur ${esc(t.entite)}. ${nb(t.max)} caractères au plus.</p><p>Commande désignée par la colonne ${esc(t.id)}. Sylob attend : ${esc(t.identifiant)||'non précisé'}.</p>`}<p>${t.colonne?`Commentaire actuel lu dans la colonne ${esc(t.colonne)}.`:'<b>Commentaire actuel introuvable</b> : ajoutez une colonne CommentaireGeneral à la requête des commandes. Sans elle, rien n’est modifiable.'}</p>${t.historique.length?`<details><summary>Dernières modifications</summary><ul>${t.historique.map(h=>`<li>${new Date(h.quand).toLocaleString('fr-FR')}, commande ${esc(h.commande)}, ${h.role==='erp'?'code présentateur':'code invité'} : ${esc(h.resultat)}.<br>Avant : ${esc(h.avant)||'(vide)'}<br>Après : ${esc(h.apres)||'(vide)'}</li>`).join('')}</ul></details>`:''}`};
// Choix des requêtes et des actions : la saisie en cours est gardée quand le panneau se redessine
const valChoix=u=>S.draft['ch-'+u.nom]??u.code;
function choix(){if(!S.usages)return S.catErr?`<p>${esc(S.catErr)}</p><button id="relire">Réessayer</button>`:'<p>Lecture des listes…</p>';
 const champ=u=>{const v=valChoix(u),o=u.options.find(x=>x.code===v),id='ch-'+u.nom,r=S.refus?.[u.nom]||u.erreur;return`<label for="${id}">${esc(u.titre)}</label><input id="${id}" list="dl-${id}" maxlength="80" autocomplete="off" spellcheck="false" value="${esc(v)}" placeholder="${u.cloudflare?'Réglage Cloudflare':'Aucun'}"${r?` aria-invalid="true"`:''} aria-describedby="i-${id}"><small id="i-${id}">${r?`<b>${esc(r)}</b>`:o?esc([o.libelle,o.type,o.entite].filter(Boolean).join(', ')):''}</small><datalist id="dl-${id}">${u.options.map(x=>`<option value="${esc(x.code)}">${esc([x.libelle,x.entite].filter(Boolean).join(', '))}</option>`).join('')}</datalist>`};
 const groupe=(g,t,p)=>`<fieldset><legend>${t}</legend>${p?`<p>${p}</p>`:''}${S.usages.filter(u=>u.genre===g).map(champ).join('')}</fieldset>`;
 return`<form id="fch">${groupe('catalogue','Listes de choix','Deux requêtes Sylob qui listent les codes possibles, pour les choisir par leur nom. Sans elles, tapez les codes.')}${groupe('requete','Requêtes')}${groupe('action','Actions')}<button class="go">Vérifier et enregistrer</button><p class="sim">Un champ vide reprend le réglage de Cloudflare, s’il existe. Le choix vaut pour tous les appareils.</p></form>`}
let lectureUsages=false;
async function lireUsages(){if(lectureUsages)return;lectureUsages=true;S.catErr='';try{S.usages=(await appel('erp/catalogue',{})).usages}catch(e){S.catErr=e.message}lectureUsages=false;if(S.tab==='lien'&&!$('pb').contains(document.activeElement))panel();else if(S.tab==='lien'&&!/^(INPUT|SELECT)$/.test(document.activeElement.tagName))panel()}
const pageLiaison=()=>`<h3>Commandes affichées</h3><p>${sylob()?'Celles de Sylob, sur tous les appareils.':'Des données fictives.'}</p><button data-source="${sylob()?'fictif':'sylob'}">${sylob()?'Revenir aux données fictives':'Afficher les commandes Sylob'}</button><h3 style="margin-top:24px">Requêtes et actions</h3>${choix()}<h3 style="margin-top:24px">Test</h3><p>Vérifie que l’application peut lire Sylob, et reconnaît les actions paramétrées. Rien n’est modifié dans l’ERP.</p><button class="go" id="tester">Tester la liaison</button><div class="lien-res">${liaison(S.liaison)}</div>`;

/* ---------- Actions ---------- */
const deposer=(files,oid)=>{if(sylob()){if(files.length)action(null,()=>deposerSylob([...files],oid));return}const noms=[...files].map(f=>f.name);if(noms.length)action(null,async()=>{await envoyer(`commandes/${oid}/documents`,{noms});vue();panel();toast(noms.length>1?'Documents ajoutés à la commande.':'Document ajouté à la commande.')})};
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;
 if(b.id==='toggle'||b.id==='close'){S.open=!(S.open??wide());panel();if(b.id==='close')$('toggle').focus()}
 if(d.tab){S.tab=d.tab;panel();$('pb').scrollTop=0;}
 if(b.id==='relire')lireUsages();
 if(d.go){if(d.go==='@act'){S.tab='act';S.erpo=24117;panel();$('pb').scrollTop=0}else{if(!wide()){S.open=false;panel()}go(d.go)}}
 if(d.inv)ouvrir(d.inv);if(d.pdf)telecharger(d.pdf);if('close' in d)$('dlg').close();
 if(d.accept)action(b,async()=>{const id=await envoyer(`chiffrages/${d.accept}/accepter`);S.erpo=id;panel();go('commande-'+id);toast(`Commande ${id} créée dans l’ERP.`)});
 if(b.id==='e-next')action(b,async()=>{const id=S.erpo,de=S.orders.find(x=>x.id===id).st;delete S.draft['e-d'];S.filt={o:'toutes',f:'toutes'};await envoyer(`erp/commandes/${id}/avancer`,{de});
  const o=S.orders.find(x=>x.id===id),f=S.invoices.find(x=>x.oid===id);
  if(f)montrer('f'+f.id,`Facture ${f.id} disponible pour le client.`,'factures');else montrer('o'+id,`Commande ${id} : ${etat(o).toLowerCase()}.`,'commandes')});
 if(d.tri){const [q,k]=d.tri.split(':'),[c,s]=tri(q);changerTri(q,k+':'+(c===k?-s:/^(cree|date|montant|ht|ttc)$/.test(k)?-1:1),b.id)}
 if(d.fo){S.filt.o=d.fo;$('puces').outerHTML=puces();$('list').innerHTML=liste();$('fo-'+d.fo).focus();save()}
 if(d.com)ouvrirCom(d.com);
 if(d.doc){b.classList.add('attente');action(null,()=>telechargerDoc(d.doc)).finally(()=>b.classList.remove('attente'))}
 if(b.id==='com-non'){const id=S.draft.com?.id;delete S.draft.com;vue();focusCom(id)}
 if(d.source)action(b,async()=>{await envoyer('erp/source',{source:d.source});S.draft.q='';S.filt.o='toutes';go('commandes');panel();toast(sylob()?(S.alerte||'Les commandes viennent maintenant de Sylob.'):'Retour aux données fictives.')});
 if(b.id==='tester')action(b,async()=>{S.liaison=await appel('erp/liaison',{});panel()});
 if(b.id==='reset')action(b,async()=>{await envoyer('erp/zero');S.vus={};S.lus=[];S.draft={};S.erpo=24117;aller();panel();toast('La démo est revenue à son point de départ.')});
});
document.addEventListener('submit',e=>{e.preventDefault();const f=e.target,b=e.submitter||f.querySelector('button');
 if(f.id==='fc'||f.id==='fq'){const c=f.id==='fc',g=k=>$((c?'cc-':'cq-')+k).value.trim();
  const v=c?{ref:g('ref'),qty:+g('qty'),due:g('wish'),po:g('po')}:{title:g('title'),qty:+g('qty'),mat:g('mat'),wish:g('wish'),docs:[...$('cq-file').files].map(x=>x.name)};
  action(b,async()=>{const id=await envoyer(c?'commandes':'chiffrages',v);Object.keys(S.draft).forEach(k=>k.startsWith(c?'cc-':'cq-')&&delete S.draft[k]);if(c)S.erpo=id;
   panel();go(c?'commande-'+id:'chiffrages');toast(c?`Commande ${id} créée dans l’ERP.`:`Demande ${id} envoyée à l’atelier.`)})}
 if(f.id==='fcom')action(b,async()=>{const c=S.draft.com,o=cmd(c.id),change=await envoyer(`commandes/${encodeURIComponent(c.id)}/commentaire`,{texte:c.txt,avant:o.com}).catch(async e=>{recevoir(await appel('etat?v='+S.version));vue();throw e});delete S.draft.com;vue();panel();focusCom(c.id);toast(change?'Commentaire enregistré dans Sylob.':'Le commentaire n’a pas changé.')});
 if(f.id==='fd')action(b,async()=>{const id=S.erpo,due=$('e-d').value;await envoyer(`erp/commandes/${id}/date`,{due});delete S.draft['e-d'];montrer('o'+id,`Commande ${id} : livraison prévue le ${fc(due)}.`,'commandes')});
 if(f.dataset.price)action(b,async()=>{const id=f.dataset.price;await envoyer(`erp/chiffrages/${id}/prix`,{prix:+$('p-'+id).value});delete S.draft['p-'+id];montrer('q'+id,`Prix de la demande ${id} envoyé au client.`,'chiffrages')});
 if(f.id==='fch')action(b,async()=>{const c={};for(const u of S.usages)if(valChoix(u).trim()!==u.code)c[u.nom]=valChoix(u).trim();if(!Object.keys(c).length)throw new Error('Rien n’a changé.');
  const r=await envoyer('erp/choix',{choix:c}),n=Object.keys(r.refus).length;S.usages=r.usages;S.refus=r.refus;for(const k of Object.keys(c))if(!(k in r.refus))delete S.draft['ch-'+k];vue();panel();toast(n?`${n} choix refusé${n>1?'s':''} : le motif est sous le champ.`:'Choix enregistrés.')});
 if(f.id==='fn')action(b,async()=>{await envoyer('erp/noms',{co:$('n-co').value,cl:$('n-cl').value,erp:$('n-erp').value});vue();panel();toast('Noms appliqués.')});
});
document.addEventListener('input',e=>{const i=e.target.id;if(/^(cc|cq|p|ch)-|^q$|^e-d$/.test(i)&&e.target.type!=='file'){S.draft[i]=e.target.value;save()}if(i==='com'&&S.draft.com){S.draft.com.txt=e.target.value;save()}if(i==='q')$('list').innerHTML=liste();total()});
document.addEventListener('change',e=>{const t=e.target;if(t.classList.contains('tri'))changerTri(t.id.slice(4),t.value,t.id);if(t.id==='ff'||t.id==='fb'){S.filt[t.id[1]]=t.value;vue();$(t.id).focus()}if(t.id==='e-o'){S.erpo=+t.value;delete S.draft['e-d'];panel();$('e-o').focus()}if(t.id==='file')deposer(t.files,t.dataset.oid)});
for(const n of['dragover','dragleave','drop'])document.addEventListener(n,e=>{const z=e.target.closest?.('#drop');if(n!=='dragleave')e.preventDefault();$('drop')?.classList.toggle('on',!!z&&n==='dragover');if(z&&n==='drop')deposer(e.dataTransfer.files,$('file').dataset.oid)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!wide()&&S.open&&!$('dlg').open){S.open=false;panel();$('toggle').focus()}});

for(const n of['pointerdown','keydown'])document.addEventListener(n,()=>{actif=Date.now()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){actif=Date.now();suivre()}});

/* ---------- Démarrage ---------- */
// Un lien vers un bon ou une facture précise remplit la recherche ; le menu l'efface
document.addEventListener('click',e=>{const a=e.target.closest('a');if(!a)return;if('q'in a.dataset||a.closest('nav')){S.draft.ql=a.dataset.q||'';if(a.dataset.q){S.filt.f='toutes';S.filt.b='toutes'}save();if(a.hash===location.hash)vue()}});
document.addEventListener('input',e=>{if(e.target.id==='ql'){S.draft.ql=e.target.value;$('zone').innerHTML=lieu()[0]==='livraisons'?listeBons():listeFactures();save()}});
async function demarrer(){try{recevoir(await appel('etat'))}catch(e){$('main').innerHTML=`<h1 tabindex="-1">Connexion impossible</h1><p>${esc(e.message)}</p>`;return setTimeout(demarrer,4000)}
 addEventListener('hashchange',aller);let w=wide();addEventListener('resize',()=>{if(w!==wide()){w=wide();S.open=null;panel()}});
 aller();panel();suivre()}
demarrer();
}
