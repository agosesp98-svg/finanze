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
    const screen=el('div','pad-screen'),value=el('output','pad-value'),result=el('p','pad-result');
    value.setAttribute('aria-live','polite');screen.append(value,result);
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
      value.textContent='€ '+(expr?expr.replace(/\./g,',').replace(/([+−×÷])/g,' $1 '):'0');
      value.classList.toggle('empty',!expr);value.classList.toggle('long',expr.length>9);
      result.textContent=maths&&total!=null?'= € '+total.toFixed(2).replace('.',','):'';
      const ready=total>0;
      track.classList.toggle('ready',ready);
      hint.textContent=ready?'Scorri per '+(/trasfer/i.test(label)?'trasferire':'salvare'):'Scrivi un importo';
    };
    const commit=()=>{const total=calc(expr);writing=true;input.value=total>0?String(total):'';input.dispatchEvent(new Event('input',{bubbles:true}));writing=false;paint()};
    pad.addEventListener('click',e=>{const b=e.target.closest('[data-key]');if(!b)return;expr=press(expr,b.dataset.key);commit()});
    input.addEventListener('input',()=>{if(!writing){expr=input.value;paint()}});
    form.addEventListener('finanze:filled',()=>{expr=input.value;paint()});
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
    const reset=()=>{start=null;dx=0;button.style.transform='';track.classList.remove('dragging')};
    button.addEventListener('pointerdown',e=>{if(!e.isPrimary||!track.classList.contains('ready'))return;start=e.clientX;max=track.clientWidth-button.offsetWidth-10;button.setPointerCapture(e.pointerId);track.classList.add('dragging')});
    button.addEventListener('pointermove',e=>{if(start==null)return;dx=Math.min(max,Math.max(0,e.clientX-start));button.style.transform='translateX('+dx+'px)'});
    button.addEventListener('pointerup',()=>{if(start==null)return;const done=dx>max*.75;reset();if(done){armed=true;form.requestSubmit(button);armed=false}});
    button.addEventListener('pointercancel',reset);
    button.addEventListener('click',e=>{
      if(armed)return;
      if(e.detail!==0){e.preventDefault();if(!still())button.animate([{transform:'translateX(0)'},{transform:'translateX(28px)'},{transform:'translateX(0)'}],{duration:380,easing:'ease-out'})}
    });
    expr=input.value||'';paint();
  }

  function done(amount,text){
    $('.done-screen')?.remove();
    const screen=el('button','done-screen');screen.type='button';
    screen.append(el('span','done-check','✓'),el('strong','',amount),el('span','',text),el('small','','Tocca per chiudere'));
    const close=()=>{screen.classList.add('leaving');setTimeout(()=>screen.remove(),still()?0:220)};
    screen.addEventListener('click',close);
    document.body.append(screen);
    setTimeout(close,2600);
  }

  /* Scorrendo di lato si passa alla pagina accanto, nell'ordine della barra. */
  function swipePages(){
    const main=$('main');let x=0,y=0,skip=true;
    main.addEventListener('touchstart',e=>{
      skip=e.touches.length!==1||!!e.target.closest('input,select,textarea,summary,.segmented,#view-wedding,#view-movements');
      x=e.touches[0].clientX;y=e.touches[0].clientY;
    },{passive:true});
    main.addEventListener('touchend',e=>{
      if(skip)return;
      const dx=e.changedTouches[0].clientX-x,dy=e.changedTouches[0].clientY-y;
      if(Math.abs(dx)<80||Math.abs(dy)>Math.abs(dx)*.5||x<24||x>innerWidth-24)return;
      const tabs=[...document.querySelectorAll('.tabbar .tab')],i=tabs.findIndex(t=>t.classList.contains('active'));
      const next=tabs[i+(dx<0?1:-1)];if(i>=0&&next)next.click();
    },{passive:true});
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
