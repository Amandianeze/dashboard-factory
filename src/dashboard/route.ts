/** The dashboard id in the address (`#/d/<id>`), for the app and for the prerendered page. */
export const currentId = () => /^#\/d\/([^/]+)/.exec(window.location.hash)?.[1];

/** Any address that is neither this nor a dashboard shows the list. */
export const isFoundations = () => window.location.hash === '#/foundations';
