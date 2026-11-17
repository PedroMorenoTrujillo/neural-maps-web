import type {PlannedFlowBody,PlannedRoute} from '@neural-maps/core';
import {SvgBuilder,MapRenderError} from './svg-budget.js';
import {escapeXml} from './xml.js';

/** Shared schematic ribbon geometry; fill and physical border remain separate. */
export function serializeFlowBody(body:PlannedFlowBody,route:PlannedRoute,routeFill:string,clipId:string):string{
 const output=new SvgBuilder();if(!body.bounds)return '';if(!/^[A-Za-z_][A-Za-z0-9_.-]{0,191}$/.test(clipId))throw new MapRenderError('INVALID_FLOW_BODY_NAMESPACE','Flow body identifiers require a bounded XML-safe namespace.','flowBody');
 const clip=body.clip;
 if(clip)output.append(`<defs><clipPath id="${clipId}" clipPathUnits="userSpaceOnUse"><circle cx="${clip.center.x}" cy="${clip.center.y}" r="${clip.radius}"/></clipPath></defs>`);
 output.append(`<g data-flow-body="ribbon" data-flow-growing="${body.growTowards}"${clip?` clip-path="url(#${clipId})"`:''}>`);
 for(const [index,part]of body.parts.entries()){
  if(!part.bounds)continue;
  output.append(`<g data-flow-body-part="${index}" data-flow-source-range="${part.sourceRange[0]} ${part.sourceRange[1]}" data-flow-start-cut="${part.startCut}" data-flow-end-cut="${part.endCut}">`);
  if(body.fill!=='none'&&body.fillOpacity>0)output.append(`<path data-flow-fill="" d="${part.fillPath}" fill="${body.inheritFill?routeFill:escapeXml(body.fill)}" fill-rule="evenodd" opacity="${route.opacity*body.fillOpacity}"/>`);
  if(body.stroke!=='none'&&body.strokeWidth>0&&part.strokePath)output.append(`<path data-flow-stroke="" d="${part.strokePath}" fill="none" stroke="${escapeXml(body.stroke)}" stroke-width="${body.strokeWidth}" opacity="${route.opacity}" stroke-linecap="butt" stroke-linejoin="round"${route.dash.length?` stroke-dasharray="${route.dash.join(' ')}"`:''}${route.dashOffset?` stroke-dashoffset="${route.dashOffset}"`:''}/>`);
  output.append('</g>');
 }
 output.append('</g>');return output.finish();
}
