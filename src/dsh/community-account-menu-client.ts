import { COMMUNITY_INTERFACE_KEY, COMMUNITY_INTERFACE_PATH } from '../domain/community-interface.js'

/** Only validated display text and same-origin destinations reach native Menu rows. */
export const accountMenuClient = `
 async function readAccountIdentity(locale, signal, items) {
   const path = items ? '/account/identity?menu=items' : '/account/identity';
   const headers = {'accept-language':locale};
   if (!items) headers.prefer = 'menu=defer';
   const response = await fetch(path, {credentials:'same-origin', cache:'no-store', headers, signal});
   if (!response.ok) throw new Error('Identity unavailable');
   return response.json();
 }
 function useAccountMenu(locale, open) {
   const [identity, setIdentity] = React.useState(null);
   const [items, setItems] = React.useState(null);
   React.useEffect(() => {
     if (identity?.locale === locale) return;
     const controller = new AbortController();
     readAccountIdentity(locale, controller.signal, false).then(account => {
       if (!controller.signal.aborted && typeof account.username === 'string' && account.username) {
         setIdentity({username:account.username, admin:account.admin === true, menuAvailable:account.menuAvailable === true, locale});
       }
     }).catch(() => {});
     return () => controller.abort();
   }, [identity, locale, open]);
   React.useEffect(() => {
     setItems(null);
     if (!open || !identity?.menuAvailable || identity.locale !== locale) return;
     const controller = new AbortController();
     readAccountIdentity(locale, controller.signal, true).then(menu => {
       if (!controller.signal.aborted && menu.username === identity.username) {
         setItems({identity, rows:accountMenuRows(menu.menuItems)});
       }
     }).catch(() => {});
     return () => controller.abort();
   }, [identity, locale, open]);
   return {username:identity?.username || '', admin:identity?.admin === true,
     extra:open && identity?.locale === locale && items?.identity === identity ? items.rows : []};
 }
 function accountMenuRows(value) {
   if (!Array.isArray(value)) return [];
   const rows=[], keys=new Set();
   for (const item of value) {
     try {
       if (!item || typeof item.key!=='string' || !${COMMUNITY_INTERFACE_KEY}.test(item.key) || keys.has(item.key) ||
           typeof item.label!=='string' || !item.label.trim() || typeof item.href!=='string' || !${COMMUNITY_INTERFACE_PATH}.test(item.href) ||
           (item.detail!==undefined && typeof item.detail!=='string') || (item.tone!==undefined && !['default','warning','danger'].includes(item.tone))) continue;
       keys.add(item.key);
       const label=h('span',{className:'phalanx-menu-entry','data-tone':item.tone||'default'},h('span',null,item.label),item.detail?h('small',null,item.detail):null);
       rows.push({id:'extension/'+item.key,label,href:item.href,danger:item.tone==='danger'});
     } catch { /* An unavailable entry does not affect the native actions. */ }
   }
   return rows;
 }
`
export const accountMenuCss =
  '.phalanx-menu-entry{display:flex;flex-direction:column;align-items:flex-start}.phalanx-menu-entry small{color:var(--dsw-alias-label-secondary);font:inherit;font-size:.85em}.phalanx-menu-entry[data-tone=warning]{color:var(--dsw-alias-state-warning-primary,var(--dsw-alias-label-primary))}'
