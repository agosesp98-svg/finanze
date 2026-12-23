/* Finanze — inserimento a tastierino, scorri per salvare, conferma, scorrimento tra le pagine.
   Scrive solo nei campi dei moduli esistenti: i salvataggi restano in app.js. */
(()=>{
  /* Calcolatrice: × e ÷ prima di + e −. Restituisce null se non c'è un importo valido. */
  function calc(expr){
    const tokens=String(expr).replace(/[+−×÷.]+$/,'').match(/\d*\.?\d+|\d+\.|[+−×÷]/g);
    if(!tokens)return null;
    const terms=[Number(tokens[0])],signs=[];
    for(let i=1;i<tokens.length;i+=2){
      const op=tokens[i],n=Number(tokens[i+1]);
      if(op==='×')terms[terms.length-1]*=n;
      else if(op==='÷'){if(!n)return null;terms[terms.length-1]/=n}
      else{signs.push(op);terms.push(n)}
    }
    const total=terms.slice(1).reduce((s,n,i)=>signs[i]==='+'?s+n:s-n,terms[0]);
    return Number.isFinite(total)?Math.round((total+Number.EPSILON)*100)/100:null;
  }
  function press(expr,key){
    if(key==='back')return expr.slice(0,-1);
    if('+−×÷'.includes(key))return expr?expr.replace(/[+−×÷.]$/,'')+key:'';
    const last=expr.split(/[+−×÷]/).pop();
    if(key==='.')return last.includes('.')?expr:expr+(last?'.':'0.');
    if(/\.\d\d$/.test(last)||last.replace(/\..*/,'').length>=7&&!last.includes('.'))return expr;
    return last==='0'?expr.slice(0,-1)+key:expr+key;
  }
  if(typeof module!=='undefined'){module.exports={calc,press};return}

  const $=(s,r=document)=>r.querySelector(s);
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
  const still=()=>matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.dataset.motion==='off';

  function enhance(form){
    if(form.dataset.pad)return;form.dataset.pad='1';
    const input=$('#mvAmount',form)||$('#trAmount',form),field=input.closest('.field'),button=$('.primary-button',form);
    let expr='',writing=false;
    const screen=el('div','pad-screen'),value=el('output','pad-value'),result=el('p','pad-result'),funds=el('p','pad-funds');
    value.setAttribute('aria-live','polite');screen.append(value,funds,result);
    const from=$('#mvAccount',form)||$('#trFrom',form),spending=!!$('#mvCategory',form)||!!$('#trFrom',form);
    let chars=[],over=false;
    field.before(screen);field.classList.add('pad-source');input.tabIndex=-1;
    const pad=el('div','pad'),ops=el('div','pad-ops'),keys=el('div','pad-keys');
    const key=(host,label,k,name)=>{const b=el('button','',label);b.type='button';b.dataset.key=k;if(name)b.setAttribute('aria-label',name);host.append(b)};
    [['+','più'],['−','meno'],['×','per'],['÷','diviso']].forEach(([k,n])=>key(ops,k,k,n));
    ['1','2','3','4','5','6','7','8','9'].forEach(k=>key(keys,k,k));
    key(keys,',','.','virgola');key(keys,'0','0');key(keys,'⌫','back','cancella');
    pad.append(ops,keys);
    const track=el('div','swipe');track.append(button,el('span','swipe-hint'));
    const hint=track.lastChild;
    ($('#mvError',form)||$('#trError',form)).before(pad);form.append(track);
    const label=button.textContent;button.setAttribute('aria-label',label);
    button.textContent='→';button.classList.add('swipe-knob');

    const paint=()=>{
      const total=calc(expr),maths=/[+−×÷]/.test(expr);
      const text='€ '+(expr?expr.replace(/\./g,',').replace(/([+−×÷])/g,' $1 '):'0');
      let same=0;while(same<chars.length&&chars[same]===text[same])same++;
      chars=[...text];
      value.replaceChildren(...chars.map((c,i)=>{const n=el('span','',c);if(i>=same&&!still())n.className='in';return n}));
      value.classList.toggle('empty',!expr);value.classList.toggle('long',expr.length>9);
      result.textContent=maths&&total!=null?'= € '+total.toFixed(2).replace('.',','):'';
      const balance=from?.selectedOptions[0]?.textContent.split('·').pop().trim()||'';
      funds.textContent=balance?'Sul portafoglio '+balance:'';
      const max=Number(balance.replace(/[^\d,-]/g,'').replace(',','.'));
      const exceeds=spending&&total>max;
      if(exceeds&&!over&&!still())screen.animate([0,-12,11,-8,6,-3,0].map(x=>({transform:'translateX('+x+'px)'})),{duration:420});
      over=exceeds;screen.classList.toggle('over',exceeds);
      if(exceeds)funds.textContent='Supera il saldo: '+balance;
      const ready=total>0;
      track.classList.toggle('ready',ready);
      hint.textContent=ready?'Scorri per '+(/trasfer/i.test(label)?'trasferire':'salvare'):'Scrivi un importo';
    };
    const commit=()=>{const total=calc(expr);writing=true;input.value=total>0?String(total):'';input.dispatchEvent(new Event('input',{bubbles:true}));writing=false;paint()};
    pad.addEventListener('click',e=>{const b=e.target.closest('[data-key]');if(!b)return;expr=press(expr,b.dataset.key);commit()});
    input.addEventListener('input',()=>{if(!writing){expr=input.value;paint()}});
    form.addEventListener('finanze:filled',()=>{expr=input.value;paint()});
    from?.addEventListener('change',paint);
    const sheet=$('#sheet'),typed=e=>{
      if(!form.isConnected){sheet.removeEventListener('keydown',typed);return}
      if(e.target.matches('input:not(.pad-source input),select,textarea')||e.metaKey||e.ctrlKey)return;
      const map={'*':'×','x':'×','/':'÷','-':'−','+':'+',',':'.','.':'.',Backspace:'back'};
      const k=/^\d$/.test(e.key)?e.key:map[e.key];
      if(k){e.preventDefault();expr=press(expr,k);commit()}
    };
    sheet.addEventListener('keydown',typed);

    /* Scorrimento: il tocco semplice non salva; tastiera e lettore schermo sì. */
    let start=null,dx=0,max=0,armed=false;
    const progress=p=>{track.style.setProperty('--p',p);screen.style.setProperty('--p',p)};
    const reset=()=>{start=null;dx=0;button.style.transform='';track.classList.remove('dragging');progress(0)};
    button.addEventListener('pointerdown',e=>{if(!e.isPrimary||!track.classList.contains('ready'))return;start=e.clientX;max=track.clientWidth-button.offsetWidth-10;button.setPointerCapture(e.pointerId);track.classList.add('dragging')});
    button.addEventListener('pointermove',e=>{if(start==null)return;dx=Math.min(max,Math.max(0,e.clientX-start));button.style.transform='translateX('+dx+'px)';progress(max?dx/max:0)});
    button.addEventListener('pointerup',()=>{if(start==null)return;const done=dx>max*.75;if(done){const r=button.getBoundingClientRect();origin={x:r.left+r.width/2,y:r.top+r.height/2}}reset();if(done){armed=true;form.requestSubmit(button);armed=false}});
    button.addEventListener('pointercancel',reset);
    button.addEventListener('click',e=>{
      if(armed)return;
      if(e.detail!==0){e.preventDefault();if(!still())button.animate([{transform:'translateX(0)'},{transform:'translateX(28px)'},{transform:'translateX(0)'}],{duration:380,easing:'ease-out'})}
    });
    expr=input.value||'';paint();
  }

  let origin=null;
  function done(amount,text){
    $('.done-screen')?.remove();
    const screen=el('button','done-screen');screen.type='button';
    const at=origin||{x:innerWidth/2,y:innerHeight*.85};origin=null;
    screen.style.setProperty('--x',at.x+'px');screen.style.setProperty('--y',at.y+'px');
    const check=el('span','done-check');check.innerHTML='<svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="23" pathLength="1"/><path d="M15 27l8 8 15-17" pathLength="1"/></svg>';
    screen.append(check,el('strong','',amount),el('span','',text),el('small','','Tocca per chiudere'));
    let closed=false;const close=()=>{if(closed)return;closed=true;screen.classList.add('leaving');setTimeout(()=>{screen.remove();document.dispatchEvent(new Event('finanze:done-closed'))},still()?0:380)};
    screen.addEventListener('click',close);
    document.body.append(screen);
    setTimeout(close,2600);
  }

  /* Scorrendo di lato si passa alla pagina accanto, nell'ordine della barra. */
  function swipePages(){
    const main=$('main');let x=0,y=0,t0=0,axis='',page=null;
    const neighbour=dx=>{const tabs=[...document.querySelectorAll('.tabbar .tab')],i=tabs.findIndex(t=>t.classList.contains('active'));return i<0?null:tabs[i+(dx<0?1:-1)]||null};
    const back=()=>{if(!page)return;const n=page,from=n.style.transform;n.style.transform='';page=null;if(from&&!still())n.animate([{transform:from},{transform:'none'}],{duration:420,easing:'cubic-bezier(.34,1.32,.5,1)'})};
    main.addEventListener('touchstart',e=>{
      const t=e.touches[0];axis='';page=null;
      if(e.touches.length!==1||t.clientX<24||t.clientX>innerWidth-24||e.target.closest('input,select,textarea,summary,.segmented,#view-wedding,#view-movements'))return;
      x=t.clientX;y=t.clientY;t0=e.timeStamp;page=document.querySelector('.view.active');
    },{passive:true});
    main.addEventListener('touchmove',e=>{
      if(!page)return;
      const dx=e.touches[0].clientX-x,dy=e.touches[0].clientY-y;
      if(!axis){if(Math.hypot(dx,dy)<10)return;axis=Math.abs(dx)>Math.abs(dy)*1.6?'x':'y';if(axis==='y'){page=null;return}page.classList.remove('enter-next','enter-prev')}
      if(!still())page.style.transform='translateX('+dx*(neighbour(dx)?.55:.16)+'px)';
    },{passive:true});
    main.addEventListener('touchend',e=>{
      if(!page||axis!=='x')return back();
      const dx=e.changedTouches[0].clientX-x,next=neighbour(dx);
      if(next&&(Math.abs(dx)>90||Math.abs(dx)>40&&Math.abs(dx)/Math.max(1,e.timeStamp-t0)>.5)){page.style.transform='';page=null;next.click()}else back();
    },{passive:true});
    main.addEventListener('touchcancel',back,{passive:true});
  }

  document.addEventListener('DOMContentLoaded',()=>{
    const body=$('#sheetBody'),sheet=$('#sheet');
    new MutationObserver(()=>{
      const form=$('#movementForm',body)||$('#transferForm',body);
      sheet.classList.toggle('keypad',!!form);
      if(form)enhance(form);
    }).observe(body,{childList:true});
    swipePages();
    const bar=$('.topbar'),measure=()=>document.documentElement.style.setProperty('--topbar',bar.offsetHeight+'px');
    new ResizeObserver(measure).observe(bar);measure();
  });
  document.addEventListener('finanze:saved',e=>done(e.detail.amount,e.detail.text));
})();
