/** The dashboard id in the address (`#/d/<id>`), for the app and for the prerendered page. */
export const currentId = () => /^#\/d\/([^/]+)/.exec(window.location.hash)?.[1];
