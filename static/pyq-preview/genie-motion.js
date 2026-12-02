/* The two-stage Genie curve used in the refined Bookshelf preview sample. */
(function () {
    'use strict';
    const clamp = value => Math.max(0, Math.min(1, value));
    const neckEase = value => { const t = clamp(value); return t*t*t*(10+t*(-15+6*t)); };
    function motionClock(p) {
        const ramp = .12, enter = u => u*u*u*(1-.5*u);
        if (p < ramp) return ramp*enter(p/ramp)/(1-ramp);
        if (p > 1-ramp) return 1-ramp*enter((1-p)/ramp)/(1-ramp);
        return (p-ramp/2)/(1-ramp);
    }
    function headAt(t) {
        const p = clamp((t-.398)/.602), p2 = p*p;
        return clamp(2.324385942*p2-1.257072391*p2*p-.067313551*p2*p2);
    }
    async function snapshot(element) {
        const box = element.getBoundingClientRect(), bleed = 28, dpr = 2;
        const image = document.createElement('canvas');
        image.width = Math.ceil((box.width+bleed*2)*dpr);
        image.height = Math.ceil((box.height+bleed*2)*dpr);
        const c = image.getContext('2d'); c.scale(dpr,dpr);
        const relative = r => ({x:r.x-box.x+bleed,y:r.y-box.y+bleed,w:r.width,h:r.height});
        const outer = getComputedStyle(element);
        c.shadowColor='rgba(49,33,21,.2)'; c.shadowBlur=24; c.shadowOffsetY=8;
        c.fillStyle=outer.backgroundColor; c.beginPath(); c.roundRect(bleed,bleed,box.width,box.height,parseFloat(outer.borderRadius)||0); c.fill();
        c.shadowBlur=0; c.shadowOffsetY=0; c.shadowColor='transparent';
        for (const node of [element,...element.querySelectorAll('*')]) {
            if (node instanceof SVGElement || node.closest('[hidden], .bpq-sr-only')) continue;
            const style=getComputedStyle(node), r=relative(node.getBoundingClientRect());
            if (r.w<=0 || r.h<=0) continue;
            if (node instanceof HTMLCanvasElement) { c.drawImage(node,r.x,r.y,r.w,r.h); continue; }
            if (style.backgroundColor!=='rgba(0, 0, 0, 0)' && style.backgroundColor!=='transparent') {
                c.fillStyle=style.backgroundColor; c.beginPath(); c.roundRect(r.x,r.y,r.w,r.h,parseFloat(style.borderRadius)||0); c.fill();
            }
            const top=parseFloat(style.borderTopWidth)||0,bottom=parseFloat(style.borderBottomWidth)||0,left=parseFloat(style.borderLeftWidth)||0,right=parseFloat(style.borderRightWidth)||0;
            if (top && bottom && left && right) {
                c.strokeStyle=style.borderTopColor; c.lineWidth=top; c.beginPath(); c.roundRect(r.x+top/2,r.y+top/2,r.w-top,r.h-top,Math.max(0,(parseFloat(style.borderRadius)||0)-top/2)); c.stroke();
            } else {
                if(top){ c.fillStyle=style.borderTopColor;c.fillRect(r.x,r.y,r.w,top); }
                if(bottom){ c.fillStyle=style.borderBottomColor;c.fillRect(r.x,r.y+r.h-bottom,r.w,bottom); }
            }
        }
        const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
        let node;
        while((node=walker.nextNode())) {
            if(node.parentElement.closest('svg, [hidden], .bpq-sr-only'))continue;
            const style=getComputedStyle(node.parentElement);
            c.font=style.font||`${style.fontSize} ${style.fontFamily}`;c.fillStyle=style.color;c.textBaseline='alphabetic';
            for(const match of node.nodeValue.matchAll(/\S+/g)) {
                const range=document.createRange();range.setStart(node,match.index);range.setEnd(node,match.index+match[0].length);
                const rect=range.getBoundingClientRect();if(rect.width===0)continue;
                const r=relative(rect), metrics=c.measureText(match[0]);
                const ascent=metrics.fontBoundingBoxAscent||parseFloat(style.fontSize)*.8,descent=metrics.fontBoundingBoxDescent||parseFloat(style.fontSize)*.2;
                c.fillText(match[0],r.x,r.y+(r.h-ascent-descent)/2+ascent);
            }
        }
        await Promise.all([...element.querySelectorAll('svg')].map(async svg=>{
            if(svg.closest('[hidden]'))return;
            const copy=svg.cloneNode(true),r=relative(svg.getBoundingClientRect());
            copy.setAttribute('xmlns','http://www.w3.org/2000/svg');copy.style.color=getComputedStyle(svg).color;
            const data='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(copy));
            await new Promise(resolve=>{const icon=new Image();icon.onload=()=>{c.drawImage(icon,r.x,r.y,r.w,r.h);resolve();};icon.onerror=resolve;icon.src=data;});
        }));
        return {image,bleed,box};
    }
    class GenieMotion {
        constructor(canvas) {
            this.canvas=canvas;this.frame=0;this.finish=null;
            this.gl=canvas.getContext('webgl',{alpha:true,antialias:true,premultipliedAlpha:true,preserveDrawingBuffer:false,powerPreference:'high-performance'});
            this.renderer=null;
            try { if(this.gl)this.renderer=this.build(); } catch (_) { this.renderer=null; }
        }
        build() {
            const gl=this.gl;
            const vertex=`precision highp float; attribute vec2 aUV; uniform vec4 uSource; uniform vec4 uTarget; uniform vec2 uResolution; uniform float uNeck; uniform float uTravel; varying vec2 vUV;
            void main(){float floorY=mix(uSource.y+uSource.w,uTarget.y+uTarget.w,uNeck);float headY=mix(uSource.y,uTarget.y,uTravel);float y=mix(headY,floorY,aUV.y);float position=clamp((y-uSource.y)/max(1.0,floorY-uSource.y),0.0,1.0);float curve=position*position*(3.0-2.0*position);float amount=uNeck*curve;float left=mix(uSource.x,uTarget.x,amount);float right=mix(uSource.x+uSource.z,uTarget.x+uTarget.z,amount);float x=mix(left,right,aUV.x);gl_Position=vec4(x/uResolution.x*2.0-1.0,1.0-y/uResolution.y*2.0,0.0,1.0);vUV=aUV;}`;
            const fragment=`precision highp float;uniform sampler2D uTexture;uniform vec2 uTextureScale;varying vec2 vUV;void main(){gl_FragColor=texture2D(uTexture,vUV*uTextureScale);}`;
            const compile=(type,source)=>{const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;};
            const program=gl.createProgram(),vs=compile(gl.VERTEX_SHADER,vertex),fs=compile(gl.FRAGMENT_SHADER,fragment);
            gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);
            if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
            const points=[];for(let row=0;row<240;row++){const a=row/240,b=(row+1)/240;points.push(0,a,1,a,0,b,0,b,1,a,1,b);}
            const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(points),gl.STATIC_DRAW);
            const uv=gl.getAttribLocation(program,'aUV');gl.enableVertexAttribArray(uv);gl.vertexAttribPointer(uv,2,gl.FLOAT,false,0,0);
            const texture=gl.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);
            gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
            const anisotropy=gl.getExtension('EXT_texture_filter_anisotropic');if(anisotropy)gl.texParameterf(gl.TEXTURE_2D,anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(8,gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
            gl.uniform1i(gl.getUniformLocation(program,'uTexture'),0);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
            gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
            const uniform=name=>gl.getUniformLocation(program,name);
            return {program,vs,fs,buffer,texture,count:points.length/2,textureScale:uniform('uTextureScale'),source:uniform('uSource'),target:uniform('uTarget'),resolution:uniform('uResolution'),neck:uniform('uNeck'),travel:uniform('uTravel')};
        }
        async run({element,trigger,overlay,veil,opening,duration=620}) {
            if(duration<=0 || !this.renderer || this.gl.isContextLost() || matchMedia('(prefers-reduced-motion: reduce)').matches)return;
            const shot=await snapshot(element), root=overlay.getBoundingClientRect(), eye=trigger.getBoundingClientRect();
            // The destination stays below the top of the preview, even in the first row.
            // No fade is applied to the sheet; its geometry flows into the eye.
            if(eye.bottom < shot.box.top+60)return;
            const gl=this.gl,r=this.renderer,dpr=Math.min(devicePixelRatio||1,2);
            this.canvas.width=Math.round(root.width*dpr);this.canvas.height=Math.round(root.height*dpr);
            const atlas=document.createElement('canvas'),pot=n=>2**Math.ceil(Math.log2(n));
            atlas.width=pot(shot.image.width);atlas.height=pot(shot.image.height);
            if(Math.max(atlas.width,atlas.height)>gl.getParameter(gl.MAX_TEXTURE_SIZE))return;
            atlas.getContext('2d').drawImage(shot.image,0,0);
            gl.viewport(0,0,this.canvas.width,this.canvas.height);gl.bindTexture(gl.TEXTURE_2D,r.texture);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,atlas);gl.generateMipmap(gl.TEXTURE_2D);
            gl.uniform2f(r.textureScale,shot.image.width/atlas.width,shot.image.height/atlas.height);
            const tipW=Math.min(22,eye.width*.5),tipH=Math.min(16,eye.height*.4);
            gl.uniform4fv(r.source,new Float32Array([shot.box.x-root.x-shot.bleed,shot.box.y-root.y-shot.bleed,shot.box.width+shot.bleed*2,shot.box.height+shot.bleed*2]));
            gl.uniform4fv(r.target,new Float32Array([eye.x-root.x+eye.width/2-tipW/2,eye.y-root.y+eye.height/2-tipH/2,tipW,tipH]));
            gl.uniform2f(r.resolution,root.width,root.height);
            const draw=t=>{gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.uniform1f(r.neck,neckEase(t/.415));gl.uniform1f(r.travel,headAt(t));gl.drawArrays(gl.TRIANGLES,0,r.count);};
            draw(opening?1:0);element.style.visibility='hidden';this.canvas.hidden=false;
            const shade=veil.animate(opening?[{opacity:0},{opacity:1}]:[{opacity:1},{opacity:0}],{duration,easing:'ease',fill:'forwards'});
            try {
                await new Promise(resolve=>{
                    this.finish=resolve;let start;
                    const frame=time=>{if(start===undefined)start=time;const p=Math.min(1,(time-start)/duration),flow=motionClock(p);draw(opening?1-flow:flow);if(p<1)this.frame=requestAnimationFrame(frame);else resolve();};
                    this.frame=requestAnimationFrame(frame);
                });
            } finally { this.finish=null;this.canvas.hidden=true;element.style.visibility='';shade.cancel(); }
        }
        cancel() { cancelAnimationFrame(this.frame);this.finish?.();this.finish=null; }
        destroy() {
            this.cancel();if(!this.renderer)return;
            const gl=this.gl,r=this.renderer;gl.deleteTexture(r.texture);gl.deleteBuffer(r.buffer);gl.deleteProgram(r.program);gl.deleteShader(r.vs);gl.deleteShader(r.fs);this.renderer=null;
        }
    }
    window.BookshelfGenieMotion=GenieMotion;
})();
