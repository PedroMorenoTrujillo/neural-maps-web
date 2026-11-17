export function mockGpu(options={}){
 let serial=0;const calls={shaders:[],deletedShaders:[],programs:[],deletedPrograms:[],buffers:[],deletedBuffers:[],vaos:[],deletedVaos:[],bufferData:[],uploads:[],draws:[],attributes:[],divisors:[],uniforms:new Map(),clears:0,viewports:[]};
 const gl={lost:false,error:0,calls};for(const [i,k] of ['VERTEX_SHADER','FRAGMENT_SHADER','HIGH_FLOAT','MAX_VERTEX_ATTRIBS','MAX_FRAGMENT_UNIFORM_VECTORS','MAX_RENDERBUFFER_SIZE','COMPILE_STATUS','LINK_STATUS','ARRAY_BUFFER','FLOAT','UNSIGNED_BYTE','COLOR_BUFFER_BIT','DEPTH_TEST','CULL_FACE','SCISSOR_TEST','BLEND','ONE','ONE_MINUS_SRC_ALPHA','DYNAMIC_DRAW','TRIANGLE_STRIP'].entries())gl[k]=i+1;gl.NO_ERROR=0;
 Object.assign(gl,{
  isContextLost:()=>gl.lost,getError:()=>{const e=gl.error;gl.error=0;return e;},getShaderPrecisionFormat:()=>options.noHighp?null:{precision:23},getParameter:p=>p===gl.MAX_VERTEX_ATTRIBS?(options.maxAttributes??16):p===gl.MAX_FRAGMENT_UNIFORM_VECTORS?224:p===gl.MAX_RENDERBUFFER_SIZE?8192:0,
  createShader:type=>{const s={id:++serial,type};calls.shaders.push(s);return s;},shaderSource:(s,text)=>{s.text=text;},compileShader:()=>{},getShaderParameter:s=>!(options.shaderFail==='vertex'&&s.type===gl.VERTEX_SHADER||options.shaderFail==='fragment'&&s.type===gl.FRAGMENT_SHADER),deleteShader:s=>calls.deletedShaders.push(s),
  createProgram:()=>{const p={id:++serial};calls.programs.push(p);return p;},attachShader:()=>{},linkProgram:()=>{},getProgramParameter:()=>!options.linkFail,deleteProgram:p=>calls.deletedPrograms.push(p),
  createVertexArray:()=>{if(options.vaoFail)return null;const v={id:++serial};calls.vaos.push(v);return v;},deleteVertexArray:v=>calls.deletedVaos.push(v),
  createBuffer:()=>{if(options.bufferFail)return null;const b={id:++serial};calls.buffers.push(b);return b;},deleteBuffer:b=>calls.deletedBuffers.push(b),
  getUniformLocation:(_p,name)=>options.uniformFail?null:{name},useProgram:()=>{},uniform2fv:(l,v)=>calls.uniforms.set(l.name,new Float32Array(v)),uniform1iv:(l,v)=>calls.uniforms.set(l.name,new Int32Array(v)),uniform4f:(l,...values)=>calls.uniforms.set(l.name,values),
  bindVertexArray:()=>{},bindBuffer:()=>{},enableVertexAttribArray:()=>{},vertexAttribPointer:(...a)=>calls.attributes.push(a),vertexAttribDivisor:(...a)=>calls.divisors.push(a),
  clearColor:()=>{},clear:()=>{calls.clears++;},viewport:(...v)=>calls.viewports.push(v),disable:()=>{},enable:()=>{},blendFunc:(...args)=>{calls.blend=args;},
  bufferData:(_target,size)=>calls.bufferData.push(size),bufferSubData:(_target,_offset,bytes,start=0,length=bytes.length)=>{calls.uploads.push({sourceBuffer:bytes.buffer,bytes:bytes.slice(start,start+length)});},drawArraysInstanced:(...args)=>calls.draws.push(args)
 });return gl;
}
