import { COMMUNITY_INTERFACE_KEY, COMMUNITY_INTERFACE_PATH } from '../domain/community-interface.js'

/** Only validated display text and same-origin destinations reach native Menu rows. */
export const accountMenuClient = `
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
