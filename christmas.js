// Thème de Noël : actif du 1er au 25 décembre (heure de Paris), puis se retire tout seul.
// Purement décoratif : aucun clic intercepté, rien d'enregistré. Aperçu hors période : ?noel=1 ; désactiver : ?noel=0
function noelActive(now = new Date()){
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',month:'numeric',day:'numeric'}).formatToParts(now);
  const month = +parts.find(p=>p.type==='month').value, day = +parts.find(p=>p.type==='day').value;
  return month===12 && day<=25;
}
(()=>{
  if(typeof document==='undefined')return;
  const flag=new URLSearchParams(location.search).get('noel');
  if(flag==='0'||(flag!=='1'&&!noelActive()))return;
  const preview=flag==='1';
  const calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rand=(a,b)=>a+Math.random()*(b-a);
  const timers=new Set();
  const later=(fn,ms)=>{const t=setTimeout(()=>{timers.delete(t);fn();},ms);timers.add(t);};

  // Illustrations vectorielles en aplats (pas d'emoji) : rendu net et identique sur tous les téléphones.
  const SKIN='#f6cfb0',CHEEK='#f4a3a0',INK='#26303b',RED='#d93b3b',RED_D='#b52b2f',GREEN='#2e9f6b',GREEN_D='#227a52',SNOW='#ffffff',GOLD='#f2b84b';
  const deer=(x,delay)=>`<g transform="translate(${x} 0)"><g class="noel-gallop" style="animation-delay:${delay}s">
    <path d="M14 7 l-3-7 M12 3 l-5-1 M16 6 l4-6 M18 2 l4 1" stroke="#b98a5e" stroke-width="2" stroke-linecap="round" fill="none"/>
    <path d="M20 32 l-7 12 M25 33 l-2 13 M43 32 l6 11 M47 31 l10 7" stroke="#6e4630" stroke-width="3.2" stroke-linecap="round" fill="none"/>
    <ellipse cx="34" cy="27" rx="16" ry="8.5" fill="#8a5a3c"/>
    <path d="M22 25 L13 11 L20 7 L28 22 Z" fill="#8a5a3c"/>
    <ellipse cx="12" cy="10" rx="7" ry="4.6" fill="#8a5a3c"/>
    <path d="M49 23 q6-3 5 3" fill="#f3e3cf"/>
    <circle cx="13" cy="8.5" r="1.2" fill="${INK}"/>
  </g></g>`;
  const SLEIGH=`<svg viewBox="-4 -8 330 92" xmlns="http://www.w3.org/2000/svg">
    <path d="M10 22 C60 30 110 30 150 26 C175 24 190 30 214 44" stroke="${GOLD}" stroke-width="1.6" fill="none" opacity=".9"/>
    ${deer(0,0)}${deer(60,.18)}${deer(120,.36)}
    <circle cx="5" cy="11" r="3.4" fill="#ff4d4d" class="noel-nose"/>
    <g class="noel-gallop" style="animation-delay:.5s">
      <path d="M262 36 c-6-18 12-30 28-22 c12 6 10 24 2 26 z" fill="#a8764f"/>
      <path d="M232 40 c0-14 10-22 20-22 c10 0 18 8 18 22 z" fill="${RED}"/>
      <circle cx="244" cy="12" r="9" fill="${SKIN}"/>
      <path d="M235 14 c0 10 4 15 9 15 c5 0 9-5 9-15 c-3 3-6 4-9 4 c-3 0-6-1-9-4z" fill="${SNOW}"/>
      <path d="M234 8 c2-12 18-14 22-2 z" fill="${RED}"/><path d="M256 6 c4 0 7 2 8 6" stroke="${RED}" stroke-width="4" stroke-linecap="round" fill="none"/>
      <rect x="232" y="5" width="25" height="5" rx="2.5" fill="${SNOW}"/><circle cx="264" cy="13" r="3" fill="${SNOW}"/><circle cx="240.5" cy="12" r="1.3" fill="${INK}"/><circle cx="247.5" cy="12" r="1.3" fill="${INK}"/>
      <path d="M212 44 H300 Q310 44 310 34 V24 Q310 18 303 21 L284 30 H226 Q212 30 212 44 Z" fill="${RED}"/>
      <path d="M216 44 H300" stroke="${RED_D}" stroke-width="3"/>
      <path d="M226 52 V58 M292 52 V58" stroke="${GOLD}" stroke-width="3" stroke-linecap="round"/>
      <path d="M314 60 H222 Q204 60 204 47" stroke="${GOLD}" stroke-width="3.4" stroke-linecap="round" fill="none"/>
    </g>
  </svg>`;
  const ELF=`<svg viewBox="0 0 100 112" xmlns="http://www.w3.org/2000/svg">
    <path d="M12 68 L26 58 L27 80 Z" fill="${SKIN}"/><path d="M90 66 L76 58 L76 80 Z" fill="${SKIN}"/>
    <circle cx="51" cy="74" r="28" fill="${SKIN}"/>
    <path d="M20 54 C26 30 52 14 80 6 C72 22 80 38 84 54 Z" fill="${GREEN}"/>
    <path d="M60 18 C70 13 76 9 80 6 C74 18 78 32 82 46 Z" fill="${GREEN_D}"/>
    <circle cx="81" cy="6" r="6.5" fill="${SNOW}"/>
    <rect x="16" y="48" width="72" height="13" rx="6.5" fill="${RED}"/>
    <circle cx="41" cy="73" r="3.4" fill="${INK}"/><circle cx="63" cy="73" r="3.4" fill="${INK}"/>
    <circle cx="42.2" cy="71.8" r="1.1" fill="#fff"/><circle cx="64.2" cy="71.8" r="1.1" fill="#fff"/>
    <circle cx="33" cy="84" r="5" fill="${CHEEK}" opacity=".7"/><circle cx="71" cy="84" r="5" fill="${CHEEK}" opacity=".7"/>
    <path d="M44 87 Q52 94 60 87" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" fill="none"/>
  </svg>`;
  const SANTA=`<svg viewBox="0 0 120 132" xmlns="http://www.w3.org/2000/svg">
    <path d="M6 132 C12 110 30 100 42 100 H74 C88 100 104 110 112 132 Z" fill="${RED}"/>
    <path d="M58 100 V132" stroke="${SNOW}" stroke-width="7"/>
    <circle cx="58" cy="76" r="23" fill="${SKIN}"/>
    <path d="M30 76 C26 104 42 124 58 124 C74 124 90 104 86 76 C80 90 70 96 58 96 C46 96 36 90 30 76 Z" fill="${SNOW}"/>
    <path d="M58 88 C52 84 44 86 41 92 C48 92 54 92 58 90 C62 92 68 92 75 92 C72 86 64 84 58 88 Z" fill="${SNOW}" stroke="#e3e8ee" stroke-width="1"/>
    <circle cx="58" cy="84" r="4.6" fill="#ee9089"/>
    <circle cx="49" cy="74" r="3" fill="${INK}"/><circle cx="67" cy="74" r="3" fill="${INK}"/>
    <path d="M44 67 q5-4 10 0 M62 67 q5-4 10 0" stroke="${SNOW}" stroke-width="3" stroke-linecap="round" fill="none"/>
    <circle cx="42" cy="82" r="4.5" fill="${CHEEK}" opacity=".6"/><circle cx="74" cy="82" r="4.5" fill="${CHEEK}" opacity=".6"/>
    <path d="M28 56 C30 24 64 8 90 20 C104 27 110 44 106 60 L98 58 C98 46 92 38 84 36 Z" fill="${RED}"/>
    <rect x="24" y="50" width="70" height="15" rx="7.5" fill="${SNOW}"/>
    <circle cx="105" cy="62" r="8" fill="${SNOW}"/>
  </svg>`;

  const css=`
  #noel-layer{position:fixed;inset:0;pointer-events:none;z-index:9000;overflow:hidden;contain:strict}
  #noel-layer *{pointer-events:none;user-select:none}
  #noel-layer svg{display:block;width:100%;height:auto;overflow:visible}
  .noel-flake{position:absolute;top:0;border-radius:50%;background:radial-gradient(circle,var(--flake) 0 45%,transparent 72%);will-change:transform;animation:noel-fall linear infinite}
  #noel-layer{--flake:rgba(132,166,204,.55)}
  html[data-theme="dark"] #noel-layer{--flake:rgba(255,255,255,.75)}
  @keyframes noel-fall{from{transform:translate3d(0,-4vh,0)}50%{transform:translate3d(var(--sway),50vh,0)}to{transform:translate3d(0,104vh,0)}}
  .noel-sleigh{position:absolute;left:100vw;width:clamp(190px,46vw,330px);filter:drop-shadow(0 6px 10px rgba(16,24,40,.14));animation:noel-cross 15s linear forwards}
  .noel-sleigh .noel-fly{animation:noel-fly 3.2s ease-in-out infinite}
  .noel-gallop{animation:noel-gallop .55s ease-in-out infinite alternate;transform-box:fill-box;transform-origin:center}
  .noel-nose{animation:noel-glow 1.1s ease-in-out infinite alternate}
  .noel-dust{position:absolute;width:5px;height:5px;border-radius:50%;background:${GOLD};box-shadow:0 0 8px 2px rgba(242,184,75,.55);animation:noel-dust 1.6s ease-out forwards}
  @keyframes noel-cross{to{transform:translateX(calc(-100vw - 100%))}}
  @keyframes noel-fly{0%,100%{transform:translateY(0) rotate(-2deg)}50%{transform:translateY(-10px) rotate(1deg)}}
  @keyframes noel-gallop{to{transform:translateY(-2.5px)}}
  @keyframes noel-glow{from{opacity:.65}to{opacity:1;filter:drop-shadow(0 0 3px #ff4d4d)}}
  @keyframes noel-dust{from{opacity:1;transform:scale(1)}to{opacity:0;transform:translate(14px,10px) scale(.2)}}
  .noel-elf{position:absolute;width:64px;filter:drop-shadow(0 4px 8px rgba(16,24,40,.16));transition:transform .75s cubic-bezier(.34,1.45,.55,1)}
  .noel-elf.left{left:0;transform:translateX(-115%) rotate(28deg)}
  .noel-elf.right{right:0;transform:translateX(115%) rotate(-28deg) scaleX(-1)}
  .noel-elf.left.peek{transform:translateX(-42%) rotate(22deg)}
  .noel-elf.right.peek{transform:translateX(42%) rotate(-22deg) scaleX(-1)}
  .noel-santa-peek{position:absolute;right:16px;bottom:0;width:92px;filter:drop-shadow(0 -2px 10px rgba(16,24,40,.12));transform:translateY(105%);transition:transform .85s cubic-bezier(.34,1.3,.55,1)}
  .noel-santa-peek.peek{transform:translateY(12%)}
  .noel-bubble{position:absolute;right:92px;bottom:112px;padding:8px 13px;border-radius:16px 16px 4px 16px;background:rgba(255,255,255,.82);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);border:1px solid rgba(16,24,40,.06);color:${RED_D};font:600 14px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;letter-spacing:.01em;box-shadow:0 10px 28px rgba(16,24,40,.14);opacity:0;transform:translateY(6px) scale(.96);transform-origin:bottom right;transition:opacity .3s,transform .3s}
  html[data-theme="dark"] .noel-bubble{background:rgba(24,30,38,.82);border-color:rgba(255,255,255,.08);color:#ffb0a8}
  .noel-santa-peek.peek+.noel-bubble{opacity:1;transform:none;transition-delay:.6s}
  `;
  const style=document.createElement('style');style.id='noel-style';style.textContent=css;
  const layer=document.createElement('div');layer.id='noel-layer';layer.setAttribute('aria-hidden','true');

  function snow(){
    const count=calm?14:(innerWidth<600?26:40);
    for(let i=0;i<count;i++){
      // Trois plans de profondeur : petits et lents au loin, plus gros et rapides devant.
      const depth=Math.random(), size=2+depth*depth*7;
      const f=document.createElement('span');f.className='noel-flake';
      f.style.left=`${rand(0,100)}vw`;f.style.width=f.style.height=`${size}px`;
      f.style.opacity=(.45+depth*.55).toFixed(2);
      f.style.setProperty('--sway',`${rand(-30,30)}px`);
      if(calm){f.style.animation='none';f.style.top=`${rand(0,95)}vh`;}
      else{const d=rand(16,24)-depth*8;f.style.animationDuration=`${d}s`;f.style.animationDelay=`${-rand(0,d)}s`;}
      layer.appendChild(f);
    }
  }
  function sleigh(){
    if(!document.hidden){
      const s=document.createElement('div');s.className='noel-sleigh';s.style.top=`${rand(7,22)}vh`;
      s.innerHTML=`<div class="noel-fly">${SLEIGH}</div>`;
      layer.appendChild(s);
      const dust=setInterval(()=>{
        if(!s.isConnected){clearInterval(dust);return;}
        const r=s.getBoundingClientRect(), d=document.createElement('span');d.className='noel-dust';
        d.style.left=`${r.right-6+rand(-4,4)}px`;d.style.top=`${r.top+r.height*.62+rand(-6,6)}px`;
        layer.appendChild(d);d.addEventListener('animationend',()=>d.remove());
      },140);
      s.addEventListener('animationend',e=>{if(e.animationName==='noel-cross'){clearInterval(dust);s.remove();}});
    }
    later(sleigh,rand(35000,60000));
  }
  function elf(){
    if(!document.hidden){
      const e=document.createElement('div');e.className=`noel-elf ${Math.random()<.5?'left':'right'}`;
      e.innerHTML=ELF;e.style.top=`${rand(30,70)}vh`;layer.appendChild(e);
      requestAnimationFrame(()=>requestAnimationFrame(()=>e.classList.add('peek')));
      later(()=>e.classList.remove('peek'),2800);
      later(()=>e.remove(),3800);
    }
    later(elf,rand(12000,24000));
  }
  function santa(){
    if(!document.hidden){
      const s=document.createElement('div');s.className='noel-santa-peek';s.innerHTML=SANTA;
      const b=document.createElement('div');b.className='noel-bubble';b.textContent='Ho ho ho !';
      layer.append(s,b);
      requestAnimationFrame(()=>requestAnimationFrame(()=>s.classList.add('peek')));
      later(()=>s.classList.remove('peek'),3400);
      later(()=>{s.remove();b.remove();},4400);
    }
    later(santa,rand(50000,80000));
  }
  function stop(){timers.forEach(clearTimeout);timers.clear();layer.remove();style.remove();clearInterval(watch);}
  // Retrait automatique à minuit le 26 même si l'application reste ouverte.
  const watch=setInterval(()=>{if(!preview&&!noelActive())stop();},10*60*1000);

  function start(){
    document.head.appendChild(style);document.body.appendChild(layer);snow();
    if(calm)return;
    later(sleigh,3000);later(elf,7000);later(santa,20000);
  }
  if(document.body)start();else document.addEventListener('DOMContentLoaded',start);
})();
