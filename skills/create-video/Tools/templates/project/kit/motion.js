/* Deterministic, critically damped house motion. No clocks, loops or bounce. */
(function () {
  const duration = Object.freeze({enter:0.45,exit:0.3,emphasis:0.3}), rise = 16;
  const spring = p => (1 - (1 + 9 * p) * Math.exp(-9 * p)) / (1 - 10 * Math.exp(-9));
  const enter = (tl, el, at = 0, vars = {}) => {
    gsap.set(el,{opacity:0});
    return tl.fromTo(el,{opacity:0,y:rise,...vars.from},{opacity:1,y:0,duration:duration.enter,ease:spring,immediateRender:false,...vars.to},at);
  };
  // Exits fade in place, preserving settled geometry and connector attachment.
  const exit = (tl, el, at = 0) => tl.fromTo(el,{opacity:1},{opacity:0,duration:duration.exit,ease:'power2.out',immediateRender:false},at);
  const swap = (tl, oldEl, newEl, at = 0) => {
    if(oldEl)exit(tl,oldEl,at);
    return enter(tl,newEl,at+(oldEl?duration.exit*.5:0));
  };
  const emphasize = (tl, el, vars, at, from) => tl.fromTo(el,from,{...vars,duration:duration.emphasis,ease:'power2.out',immediateRender:false},at);
  window.VideoMotion=Object.freeze({duration,rise,move:0.6,stagger:0.09,mass:1,stiffness:225,damping:30,ease:'power2.out',spring,enter,exit,swap,emphasize});
})();
