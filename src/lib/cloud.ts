/**
 * 這個網站有沒有接後端。GitHub Pages 只放前端，部署時設 VITE_CLOUD_ENABLED=false，
 * 登入、雲端同步與推播就不顯示，避免使用者按了才發現不能用。
 */
export const CLOUD_ENABLED = import.meta.env.VITE_CLOUD_ENABLED !== 'false';
