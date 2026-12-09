(()=>{
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];

/* docs: filter the sidebar */
const q=$('#q');
if(q){q.addEventListener('input',()=>{const v=q.value.trim().toLowerCase();
  $$('.grp').forEach(g=>{let n=0;g.querySelectorAll('a').forEach(a=>{const m=!v||a.dataset.t.includes(v);a.hidden=!m;n+=m});g.hidden=!n})});
  q.addEventListener('keydown',e=>{if(e.key==='Enter'){const a=$$('.grp a').find(x=>!x.hidden);if(a)location.href=a.href}});
  addEventListener('keydown',e=>{if(e.key==='/'&&document.activeElement!==q&&!/input|textarea/i.test(document.activeElement.tagName)){e.preventDefault();q.focus()}})}

/* docs: mobile menu */
const menu=$('#menu'),side=$('#side');
if(menu)menu.onclick=()=>{const o=side.classList.toggle('open');menu.setAttribute('aria-expanded',o);document.body.style.overflow=o?'hidden':''};

/* docs: current section in "On this page" */
const tl=$$('.toc a');
if(tl.length){const map=new Map(tl.map(a=>[decodeURIComponent(a.hash.slice(1)),a]));
  const io=new IntersectionObserver(es=>{es.forEach(e=>{if(e.isIntersecting){tl.forEach(a=>a.classList.remove('on'));const a=map.get(e.target.id);if(a)a.classList.add('on')}})},{rootMargin:'-80px 0px -70% 0px'});
  map.forEach((_,id)=>{const h=document.getElementById(id);if(h)io.observe(h)})}

/* code blocks: copy button */
$$('.prose .highlight, .prose pre:not(.highlight pre)').forEach(b=>{if(b.closest('.highlight')!==b&&b.closest('.highlight'))return;
  const btn=document.createElement('button');btn.className='copy';btn.type='button';btn.textContent='Copy';
  btn.onclick=()=>{const t=(b.querySelector('code')||b).innerText;navigator.clipboard.writeText(t).then(()=>{btn.textContent='Copied';setTimeout(()=>btn.textContent='Copy',1400)})};
  b.append(btn)});

/* blog: topic filter */
const f=$('#filt');
if(f)f.onclick=e=>{const b=e.target.closest('button');if(!b)return;$$('#filt button').forEach(x=>x.classList.toggle('on',x===b));
  const t=b.dataset.tag;$$('#rows .row').forEach(r=>r.hidden=!!t&&!r.dataset.tags.split(' ').includes(t))};
})();
