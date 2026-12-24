(() => {
  const demo=document.getElementById("demo");
  const original=document.getElementById("original-view");
  const calm=document.getElementById("calm-view");
  const close=document.getElementById("demo-close");
  function select(isCalm) {
    demo.dataset.calm=String(isCalm);
    original.setAttribute("aria-pressed",String(!isCalm));
    calm.setAttribute("aria-pressed",String(isCalm));
    demo.querySelector(".demo-backdrop").setAttribute("aria-hidden",String(!isCalm));
  }
  original.addEventListener("click",()=>select(false));
  calm.addEventListener("click",()=>select(true));
  close.addEventListener("click",()=>{select(false);original.focus();});
})();
