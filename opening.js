/* オープニング専用。教材データの保存は app.js に任せる。 */
window.QuestOpening = (() => {
  const areas = [
    ['物質の構成','ATOMIC WORLD','⚛','#22d3ee'],
    ['物質の変化','REACTION LAB','⚗','#fb923c'],
    ['理論化学','CHEMICAL THEORY','∑','#60a5fa'],
    ['無機化学','ELEMENT WORLD','◇','#c084fc'],
    ['有機化学','ORGANIC WORLD','⬡','#4ade80'],
    ['高分子・天然物','MOLECULAR WORLD','⌬','#f472b6']
  ];
  function init({getStats, selectDeck}) {
    const root = document.getElementById('questOpening');
    const intro = root.querySelector('.quest-intro');
    const menu = root.querySelector('.quest-menu');
    const grid = root.querySelector('.quest-grid');
    const home = document.getElementById('questHome');
    const main = document.querySelector('main');
    const header = document.querySelector('header');
    let selecting = false;
    function refresh() {
      const {rows,total,known} = getStats();
      root.querySelectorAll('.quest-total').forEach(el => el.textContent = total);
      root.querySelector('.quest-progress').textContent = `${known} / ${total} 問`;
      root.querySelector('.quest-overall-fill').style.width = `${total ? known/total*100 : 0}%`;
      grid.replaceChildren();
      rows.forEach((r,i) => {
        const [name,en,symbol,color] = areas[i];
        const pct = r.total ? Math.round(r.known/r.total*100) : 0;
        const complete = r.total > 0 && r.known === r.total;
        const b = document.createElement('button');
        b.type='button'; b.className='quest-area'+(complete?' quest-cleared':'');
        b.style.setProperty('--area',color);
        b.innerHTML=`<span class="quest-area-top">AREA 0${i+1}<span class="quest-symbol" aria-hidden="true">${symbol}</span></span><strong>${name}</strong><small>${en}</small><span class="quest-percent">${pct}% ${complete?' · CLEAR!':''}</span><span class="quest-track"><i style="width:${pct}%"></i></span><span class="quest-count">${r.known} / ${r.total} 問</span>`;
        b.addEventListener('click',async()=>{
          if(selecting)return; selecting=true;
          grid.querySelectorAll('button').forEach(x=>x.disabled=true);
          try { if(await selectDeck(i)) close(); }
          finally { selecting=false; grid.querySelectorAll('button').forEach(x=>x.disabled=false); }
        });
        grid.append(b);
      });
    }
    function show(first) {
      refresh(); root.hidden=false; intro.hidden=!first; menu.hidden=first;
      document.body.classList.add('quest-active'); main.inert=true; header.inert=true;
      (first?root.querySelector('.quest-start'):grid.querySelector('button'))?.focus({preventScroll:true});
      root.scrollTop=0;
    }
    function close(){root.hidden=true; document.body.classList.remove('quest-active');main.inert=false;header.inert=false;home.focus({preventScroll:true});window.scrollTo(0,0);}
    root.querySelector('.quest-start').addEventListener('click',()=>show(false));
    root.querySelector('.quest-back').addEventListener('click',()=>{if(!selecting)show(true);});
    home.addEventListener('click',()=>show(false));
    // 管理者は教材編集に直接入る。生徒はタイトルから開始。
    if(new URLSearchParams(location.search).get('admin')!=='1')show(true);
  }
  return {init};
})();
