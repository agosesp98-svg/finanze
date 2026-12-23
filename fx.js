/* Finanze — movimento: transizioni, numeri, elenchi, indicatori. Solo aspetto: non tocca dati. */
(()=>{
  const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
  const still=()=>matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.dataset.motion==='off';
  const spring='cubic-bezier(.34,1.32,.5,1)',out='cubic-bezier(.22,1,.36,1)';
  const play=(n,frames,opt)=>still()||!n?.animate?null:n.animate(frames,{duration:420,easing:out,fill:'backwards',...opt});
  const view=()=>$('.view.active')?.id.replace('view-','');

  /* La cifra principale scorre dal valore precedente al nuovo. */
  function money(){
    const host=$('#spendValue');if(!host)return;
    const format=n=>new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',useGrouping:'always'}).format(n);
    const parse=t=>Number(t.replace(/[^\d,−-]/g,'').replace('−','-').replace(',','.'));
    let shown=0,frame=0;
    const watch=new MutationObserver(()=>{
      const final=host.innerHTML,target=parse(host.textContent),from=shown;
      cancelAnimationFrame(frame);shown=target;
      if(still()||!Number.isFinite(target)||Math.abs(target-from)<.01)return;
      const t0=performance.now();
      const write=html=>{host.innerHTML=html;watch.takeRecords()};
      const step=now=>{
        const k=Math.min(1,(now-t0)/800),e=1-Math.pow(1-k,4);
        if(k===1){write(final);return}
        const text=format(from+(target-from)*e),cut=text.lastIndexOf(',');
        write(text.slice(0,cut)+'<span class="cents">'+text.slice(cut)+'</span>');
        frame=requestAnimationFrame(step);
      };
      step(t0);
    });
    watch.observe(host,{childList:true});
  }

  /* Elenchi: le righe arrivano una dopo l'altra, le barre si riempiono. */
  function cascade(root){
    if(!root||still())return;
    const rows=$$('.list-row,.home-budget,.goal-card,.projection-row,.attention-action,.home-salary,.plan-summary,.movement-overview-item,.goals-overview>div',root)
      .filter(n=>n.offsetParent).slice(0,9);
    rows.forEach((n,i)=>play(n,[{opacity:0,transform:'translateY(18px) scale(.98)'},{opacity:1,transform:'none'}],{delay:60+i*38,duration:460}));
    $$('.home-budget em,.progress i,.wedding-progress i',root).forEach((n,i)=>play(n,[{width:'0%'},{width:n.style.width}],{delay:200+i*60,duration:700}));
  }

  /* Un movimento appena registrato si annuncia nella lista. */
  function newRows(){
    const host=$('#homeMovements');if(!host)return;
    let known=null;
    new MutationObserver(()=>{
      const rows=$$('[data-movement]',host),ids=new Set(rows.map(n=>n.dataset.movement));
      if(known&&!still())rows.filter(n=>!known.has(n.dataset.movement)).slice(0,3).forEach(n=>{
        const go=()=>{n.scrollIntoView&&play(n,[{opacity:0,transform:'translateX(-40px)',background:'rgba(31,191,74,.3)'},{opacity:1,transform:'none',background:'rgba(31,191,74,.3)',offset:.35},{opacity:1,background:'transparent'}],{duration:1300})};
        $('.done-screen')?document.addEventListener('finanze:done-closed',go,{once:true}):go();
      });
      known=ids;
    }).observe(host,{childList:true});
  }

  /* Il mazzetto a destra si apre nelle carte, e al ritorno si richiude. */
  function cards(){
    let from=null;
    const rects=sel=>$$(sel).map(n=>n.getBoundingClientRect());
    document.addEventListener('click',e=>{
      const t=e.target.closest('[data-view]');if(!t||still())return;
      const here=view(),there=t.dataset.view;
      if(here==='today'&&there==='wallets')from={to:'wallets',r:rects('.hero-stack i')};
      else if(here==='wallets'&&there==='today')from={to:'today',r:rects('.wallet-cards .account-card').slice(0,3)};
      else return;
      requestAnimationFrame(()=>{
        const f=from;from=null;if(!f||!f.r.length||view()!==f.to)return;
        $('.view.active').classList.remove('enter-next','enter-prev');
        const targets=f.to==='wallets'?$$('.wallet-card'):$$('.hero-stack i');
        targets.forEach((n,i)=>{
          const a=f.r[Math.min(i,f.r.length-1)],b=n.getBoundingClientRect();if(!b.width)return;
          n.style.animation='none';n.style.transformOrigin='top left';
          play(n,[{transform:`translate(${a.left-b.left}px,${a.top-b.top}px) scale(${a.width/b.width},${a.height/b.height})`},{transform:'none'}],{duration:620,delay:i*55,easing:spring});
        });
        if(f.to==='wallets'){
          $$('.wallet-card-actions button').forEach((n,i)=>play(n,[{opacity:0,transform:'scale(.2)'},{opacity:1,transform:'none'}],{delay:330+i*40,easing:spring}));
          play($('#view-wallets .page-head'),[{opacity:0},{opacity:1}],{delay:150});
        }
      });
    },true);
  }

  /* Indicatore che scivola tra le voci dei selettori. */
  const last=new Map();
  function thumb(group){
    const on=$('button.active',group);if(!on||!on.offsetWidth)return;
    let t=$(':scope>.thumb',group);
    const key=group.id||[...group.classList].find(c=>c!=='segmented'&&c!=='has-thumb')||'sheet';
    const place=(x,w)=>{t.style.width=w+'px';t.style.transform='translateX('+x+'px)'};
    if(!t){
      t=document.createElement('i');t.className='thumb';t.setAttribute('aria-hidden','true');group.prepend(t);group.classList.add('has-thumb');
      const prev=last.get(key);
      if(prev&&!still()){place(prev[0],prev[1]);void t.offsetWidth}
    }
    t.style.top=on.offsetTop+'px';t.style.height=on.offsetHeight+'px';
    place(on.offsetLeft,on.offsetWidth);last.set(key,[on.offsetLeft,on.offsetWidth]);
  }
  const thumbs=()=>$$('.segmented,.wedding-tabbar').forEach(thumb);

  /* La pagina dietro arretra quando si apre un pannello. */
  function depth(){
    const sheet=$('#sheet'),main=$('main');
    let open=false;
    new MutationObserver(()=>{
      const now=sheet.classList.contains('open');
      if(now&&!open)main.style.transformOrigin='50% '+(scrollY+innerHeight*.3)+'px';
      open=now;document.documentElement.classList.toggle('sheet-open',now);
    }).observe(sheet,{attributes:true,attributeFilter:['class']});
  }

  /* Scorrendo, il pannello sale e la cifra si ritira. */
  function parallax(){
    let queued=false;
    addEventListener('scroll',()=>{
      if(queued)return;queued=true;
      requestAnimationFrame(()=>{
        queued=false;const hero=$('.hero');if(!hero)return;
        const k=still()?0:Math.min(1,Math.max(0,scrollY/260));
        hero.style.setProperty('--away',k.toFixed(3));
      });
    },{passive:true});
  }

  /* Cerchio che si allarga dal punto toccato. */
  function ripple(){
    document.addEventListener('pointerdown',e=>{
      const b=e.target.closest('.pad button,.hero-button,.pill-button,.home-due-row,.wallet-card-actions button,.spent-pill,.primary-button:not(.swipe-knob)');
      if(!b||still())return;
      const r=b.getBoundingClientRect(),dot=document.createElement('i');
      const size=Math.max(r.width,r.height)*2.2;
      dot.className='ripple';dot.setAttribute('aria-hidden','true');
      dot.style.cssText=`width:${size}px;height:${size}px;left:${e.clientX-r.left-size/2}px;top:${e.clientY-r.top-size/2}px`;
      b.classList.add('rippling');b.append(dot);
      dot.animate([{transform:'scale(0)',opacity:.22},{transform:'scale(1)',opacity:0}],{duration:520,easing:out}).onfinish=()=>dot.remove();
    },{passive:true});
  }

  document.addEventListener('DOMContentLoaded',()=>{
    money();newRows();cards();depth();parallax();ripple();
    let shown='today';
    const changed=new MutationObserver(()=>{
      const now=view();
      if(now&&now!==shown){const skip=now==='wallets'&&shown==='today';shown=now;requestAnimationFrame(()=>{thumbs();if(!skip)cascade($('.view.active'))})}
      const bounce=$('.tabbar .tab.active svg');
      if(bounce&&bounce!==changed.icon){changed.icon=bounce;play(bounce,[{transform:'scale(.5) rotate(-18deg)'},{transform:'none'}],{duration:520,easing:spring})}
    });
    $$('.view').forEach(v=>changed.observe(v,{attributes:true,attributeFilter:['class']}));
    document.addEventListener('click',e=>{
      const home=e.target.closest('[data-home-tab]'),plan=e.target.closest('[data-plan-tab]');
      if(!home&&!plan&&!e.target.closest('.segmented,.wedding-tabbar'))return;
      requestAnimationFrame(()=>{thumbs();
        if(home)cascade($('[data-home-panel="'+home.dataset.homeTab+'"]'));
        if(plan)$$('[data-panel="'+plan.dataset.planTab+'"]').forEach(cascade);
      });
    });
    new MutationObserver(()=>requestAnimationFrame(thumbs)).observe($('#sheetBody'),{childList:true});
    const wedding=$('#weddingRoot');if(wedding)new MutationObserver(()=>requestAnimationFrame(thumbs)).observe(wedding,{childList:true});
    addEventListener('resize',thumbs);
    const boot=$('#boot');
    const start=()=>{thumbs();cascade($('.view.active'));
      $$('.hero-stack i').forEach((n,i)=>play(n,[{transform:'translateX(70px)'},{transform:'none'}],{delay:180+i*80,duration:600,easing:spring}));
      $$('.hero-actions button,.spent-pill').forEach((n,i)=>play(n,[{opacity:0,transform:'translateY(14px)'},{opacity:1,transform:'none'}],{delay:120+i*60}));
    };
    if(boot.classList.contains('hide'))start();
    else new MutationObserver((_,o)=>{if(boot.classList.contains('hide')){o.disconnect();start()}}).observe(boot,{attributes:true,attributeFilter:['class']});
  });
})();
