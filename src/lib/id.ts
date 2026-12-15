let n = 0;
export const uid = (prefix = 'id') => `${prefix}-${Date.now().toString(36)}-${(n++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
