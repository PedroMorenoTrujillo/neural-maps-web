/** Scoped defaults for the framework-independent map explorer. */
export const explorerStyles=`
.nm-map-accessibility{
 --nm-line:var(--neu-border,#dbe2ed);--nm-muted:var(--neu-text-muted,#475569);
 --nm-panel:var(--neu-surface,#fff);--nm-tint:var(--neu-surface-muted,#f1f5f9);
 --nm-accent:var(--neu-primary,#075adb);
 color:var(--neu-text,#102a43);background:var(--nm-panel);font-family:inherit;font-size:.875rem;line-height:1.5;
 min-width:0;width:100%;max-width:100%;box-sizing:border-box;container-type:inline-size;
 padding:1rem 0 .375rem;margin-block-start:1rem;border-block-start:1px solid var(--nm-line)
}
.nm-map-accessibility p{margin:0;color:var(--nm-muted);font:inherit;overflow-wrap:anywhere}
.nm-map-accessibility [data-map-a11y-range],.nm-map-accessibility .nm-a11y-page{color:inherit;font-weight:600}
.nm-map-accessibility [data-map-a11y-range]{margin-block:.875rem .5rem}
.nm-map-accessibility button{min-width:44px;min-height:44px;padding:.5rem .875rem;color:inherit;background:var(--nm-panel);font:inherit;font-weight:500;cursor:pointer;border:1px solid var(--nm-line);border-radius:.5rem;max-width:100%;box-sizing:border-box;white-space:normal;overflow-wrap:anywhere}
.nm-map-accessibility button:disabled{opacity:.6;cursor:default}
.nm-map-accessibility button:enabled:hover{background:var(--nm-tint);border-color:var(--nm-accent)}
.nm-map-accessibility button:focus-visible,.nm-map-accessibility [tabindex]:focus-visible{outline:2px solid var(--nm-accent);outline-offset:2px;box-shadow:none}
.nm-map-accessibility ol{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.625rem;list-style:none;padding:0;margin:0}
.nm-map-accessibility li{min-width:0;margin:0}
.nm-map-accessibility button[data-map-a11y-item]{display:flex;align-items:center;text-align:start;justify-content:space-between;gap:.5rem;width:100%;height:100%;padding:.5rem .75rem;line-height:1.35}
.nm-map-accessibility .nm-a11y-name{font-weight:600}
.nm-map-accessibility .nm-a11y-value{color:var(--nm-muted);font-variant-numeric:tabular-nums;font-size:.8125rem;text-align:end}
.nm-map-accessibility [data-map-a11y-detail]:not(:empty){margin-block-start:.75rem}
.nm-map-accessibility .nm-a11y-actions{display:flex;gap:.625rem;flex-wrap:wrap;margin-block-start:.75rem}
.nm-map-accessibility [data-map-a11y-table]{margin-block-start:1rem;padding-block-start:1rem;border-block-start:1px solid var(--nm-line);display:flex;align-items:center;gap:.75rem;flex-wrap:wrap}
.nm-map-accessibility .nm-a11y-page{margin-inline-end:auto}
.nm-map-accessibility [data-map-a11y-table] .nm-a11y-actions{margin:0}
.nm-map-accessibility .nm-a11y-scroll{width:100%;max-width:100%;min-width:0;overflow:auto;box-sizing:border-box;border:1px solid var(--nm-line);border-radius:.625rem}
.nm-map-accessibility table{border-collapse:separate;border-spacing:0;width:100%;font:inherit;table-layout:auto}
.nm-map-accessibility table :is(th,td){font:inherit;text-align:start;vertical-align:middle;border:0;border-bottom:1px solid var(--nm-line);padding:.625rem .75rem;color:inherit;background:var(--nm-panel);min-width:4rem;max-width:22rem;overflow-wrap:break-word}
.nm-map-accessibility table th{color:var(--nm-muted);background:var(--nm-tint);font-size:.8125rem;font-weight:600;line-height:1.35;overflow-wrap:normal}
.nm-map-accessibility table td:first-child{min-width:7rem}
.nm-map-accessibility table td:nth-child(2){min-width:7rem;font-weight:500}
.nm-map-accessibility table td[data-type=number]{font-variant-numeric:tabular-nums;font-weight:600}
.nm-map-accessibility table td[data-type=null]{color:var(--nm-muted);font-family:monospace;font-size:.8125rem}
.nm-map-accessibility table tr:last-child td{border-block-end:0}
.nm-map-accessibility table tbody tr:hover td{background:var(--nm-tint)}
@container(max-width:46rem){.nm-map-accessibility ol{grid-template-columns:repeat(2,minmax(0,1fr))}}
@container(max-width:32rem){.nm-map-accessibility ol{grid-template-columns:minmax(0,1fr)}.nm-map-accessibility .nm-a11y-actions{width:100%}.nm-map-accessibility .nm-a11y-actions button{flex:1;padding-inline:.5rem}}
.nm-map-accessibility-high-contrast{--nm-line:#000;--nm-muted:#000;--nm-panel:#fff;--nm-tint:#eee;--nm-accent:#000;color:#000}
@media(forced-colors:active){.nm-map-accessibility button:focus-visible,.nm-map-accessibility [tabindex]:focus-visible{outline-color:Highlight}}
`;
