// Owner: Time And Time Studio
export function bindMenus() {
  const triggers = document.querySelectorAll('.menu-trigger');
  const menus = document.querySelectorAll('.menu-pop');
  let active = null, closeTimer = null;
  function cancelClose() { clearTimeout(closeTimer); closeTimer = null; }
  function close() {
    cancelClose();
    menus.forEach(menu => { menu.hidden = true; });
    triggers.forEach(button => { button.classList.remove('open'); button.setAttribute('aria-expanded', 'false'); });
    active = null;
  }
  function show(button) {
    cancelClose(); if (active === button) return; close();
    const menu = document.getElementById('menu-' + button.dataset.menu); if (!menu) return;
    active = button; menu.hidden = false; button.classList.add('open'); button.setAttribute('aria-expanded', 'true');
    const rect = button.getBoundingClientRect();
    menu.style.top = rect.bottom + 'px'; menu.style.left = Math.max(0, Math.min(rect.left, innerWidth - menu.offsetWidth)) + 'px';
  }
  const leave = () => { cancelClose(); closeTimer = setTimeout(close, 100); };
  triggers.forEach(button => {
    button.onclick = event => { event.preventDefault(); event.stopPropagation(); };
    button.onmouseenter = () => show(button);
    button.onmouseleave = leave;
  });
  menus.forEach(menu => {
    menu.addEventListener('mouseenter', cancelClose);
    menu.addEventListener('mouseleave', leave);
    menu.addEventListener('click', event => { if (event.target.closest('button')) close(); });
  });
  document.addEventListener('click', event => { if (!event.target.closest('.menu-pop,.menu-trigger')) close(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  window.addEventListener('resize', close);
}
