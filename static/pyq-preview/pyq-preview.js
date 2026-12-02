/* Reusable Bookshelf PDF viewer. Requires PDF.js and genie-motion.js. */
(function () {
    'use strict';
    let sequence=0;
    class PyqPreview {
        constructor(options={}) {
            if(!options.pdfjsLib?.getDocument)throw new Error('Pass the imported PDF.js library as pdfjsLib.');
            this.options={buttonSelector:'[data-pyq-preview]',duration:620,...options};
            this.pdfjsLib=options.pdfjsLib;this.phase='closed';this.version=0;this.disposed=false;
            this.task=null;this.pdf=null;this.renderTask=null;this.pageNumber=1;this.pendingClose=false;
            this.firstPages=new Map();
            this.cachedDocument=null;
            this.id=`bpq-${++sequence}`;
            this.overlay=document.createElement('div');this.overlay.className='bpq-overlay';this.overlay.hidden=true;
            this.overlay.innerHTML=`<div class="bpq-veil" aria-hidden="true"></div>
                <section class="bpq-dialog" role="dialog" aria-modal="true" aria-labelledby="${this.id}-title" aria-describedby="${this.id}-meta">
                    <header class="bpq-header"><div class="bpq-heading"><h2 class="bpq-title" id="${this.id}-title">PDF preview</h2><p class="bpq-meta" id="${this.id}-meta"></p></div><button type="button" class="bpq-icon-button bpq-close" aria-label="Close PDF preview"><i data-lucide="x" aria-hidden="true"></i></button></header>
                    <div class="bpq-paper-wrap"><canvas class="bpq-page" role="img" aria-label="PDF page"></canvas><p class="bpq-error" hidden></p></div>
                    <p class="bpq-text bpq-sr-only"></p>
                    <footer class="bpq-footer"><div class="bpq-pagination"><button type="button" class="bpq-icon-button bpq-previous" aria-label="Previous PDF page"><i data-lucide="chevron-left" aria-hidden="true"></i></button><span class="bpq-page-label" aria-live="polite"></span><button type="button" class="bpq-icon-button bpq-next" aria-label="Next PDF page"><i data-lucide="chevron-right" aria-hidden="true"></i></button></div><a class="bpq-open" target="_blank" rel="noopener noreferrer">Open PDF <i data-lucide="arrow-up-right" aria-hidden="true"></i></a></footer>
                </section><canvas class="bpq-motion" hidden aria-hidden="true"></canvas>`;
            this.live=document.createElement('div');this.live.className='bpq-sr-only';this.live.setAttribute('role','status');this.live.setAttribute('aria-live','polite');
            document.body.append(this.overlay,this.live);
            const find=selector=>this.overlay.querySelector(selector);
            this.dialog=find('.bpq-dialog');this.veil=find('.bpq-veil');this.paper=find('.bpq-page');this.error=find('.bpq-error');this.closeButton=find('.bpq-close');this.prev=find('.bpq-previous');this.next=find('.bpq-next');this.pageLabel=find('.bpq-page-label');this.openLink=find('.bpq-open');this.text=find('.bpq-text');
            this.motion=window.BookshelfGenieMotion?new window.BookshelfGenieMotion(find('.bpq-motion')):null;
            this.abort=new AbortController();const listener={signal:this.abort.signal};
            this.closeButton.addEventListener('click',()=>this.close(),listener);this.veil.addEventListener('click',()=>this.close(),listener);
            this.prev.addEventListener('click',()=>this.turn(-1),listener);this.next.addEventListener('click',()=>this.turn(1),listener);
            document.addEventListener('click',event=>{
                if(!(event.target instanceof Element))return;
                const button=event.target.closest(this.options.buttonSelector);
                if(!button || button.disabled || button.getAttribute('aria-disabled')==='true')return;
                event.preventDefault();this.open(button);
            },listener);
            document.addEventListener('keydown',event=>{
                if(this.phase==='closed')return;
                if(event.key==='Escape'){event.preventDefault();this.close();return;}
                if(event.key!=='Tab' || this.overlay.hidden)return;
                const controls=[...this.dialog.querySelectorAll('button:not(:disabled),a[href]')].filter(el=>!el.hidden && el.getClientRects().length);
                const first=controls[0],last=controls.at(-1);
                if(event.shiftKey && (document.activeElement===first || !this.dialog.contains(document.activeElement))){event.preventDefault();last?.focus();}
                else if(!event.shiftKey && (document.activeElement===last || !this.dialog.contains(document.activeElement))){event.preventDefault();first?.focus();}
            },listener);
            window.addEventListener('resize',()=>{
                if(this.phase==='loading' || this.phase==='opening' || this.phase==='closing'){this.motion?.cancel();return;}
                clearTimeout(this.resizeTimer);this.resizeTimer=setTimeout(()=>{if(this.phase==='open' && this.pdf)this.refreshPage();},120);
            },listener);
            document.addEventListener('visibilitychange',()=>{if(document.hidden)this.motion?.cancel();},listener);
            window.lucide?.createIcons({attrs:{width:18,height:18}});
        }
        setPhase(value){this.phase=value;this.overlay.dataset.state=value;}
        lockBackground() {
            this.background=[...document.body.children].filter(el=>el!==this.overlay && el!==this.live && !['SCRIPT','STYLE','LINK'].includes(el.tagName)).map(el=>[el,el.inert]);
            this.background.forEach(([el])=>el.inert=true);
            this.bodyOverflow=document.body.style.overflow;this.bodyPadding=document.body.style.paddingRight;
            const gap=window.innerWidth-document.documentElement.clientWidth;
            if(gap>0)document.body.style.paddingRight=`${parseFloat(getComputedStyle(document.body).paddingRight)+gap}px`;
            document.body.style.overflow='hidden';
        }
        unlockBackground(){
            this.background?.forEach(([el,inert])=>el.inert=inert);this.background=null;
            if(this.bodyOverflow!==undefined){document.body.style.overflow=this.bodyOverflow;document.body.style.paddingRight=this.bodyPadding;this.bodyOverflow=undefined;}
        }
        validUrl(value){
            const url=new URL(value,document.baseURI);
            if(!['http:','https:','blob:','file:'].includes(url.protocol))throw Error('Choose a valid PDF address.');
            return url.href;
        }
        async open(button,details={}) {
            if(this.disposed || this.phase!=='closed')return;
            this.trigger=button;this.previousFocus=document.activeElement;this.pendingClose=false;
            const requestVersion=++this.version;
            this.setPhase('loading');button?.setAttribute('aria-busy','true');this.live.textContent='Loading PDF preview. Press Escape to cancel.';
            try {
                const data=button?.dataset||{};
                this.url=this.validUrl(details.url||data.pdfUrl||'');
                const title=details.title||data.pdfTitle||'PDF preview',code=details.code||data.subjectCode,year=details.year||data.examYear;
                this.overlay.querySelector('.bpq-title').textContent=title;
                this.overlay.querySelector('.bpq-meta').textContent=[code,year?`Exam year ${year}`:''].filter(Boolean).join(' · ');
                this.openLink.href=this.validUrl(details.openUrl||data.openUrl||this.url);this.paper.hidden=false;this.error.hidden=true;this.text.textContent='';
                this.overlay.hidden=false;this.dialog.style.visibility='hidden';this.lockBackground();
                this.dialog.setAttribute('aria-busy','true');this.drawLoadingPage();
                const pdfOptions={url:this.url,isEvalSupported:false,...this.options.pdfOptions};
                const base=this.options.assetBase;
                if(base){pdfOptions.cMapUrl=new URL('cmaps/',base).href;pdfOptions.cMapPacked=true;pdfOptions.standardFontDataUrl=new URL('standard_fonts/',base).href;pdfOptions.wasmUrl=new URL('wasm/',base).href;}
                const reusable=this.cachedDocument?.url===this.url && this.cachedDocument.expires>Date.now() && !this.cachedDocument.task.destroyed;
                this.task=reusable?this.cachedDocument.task:this.pdfjsLib.getDocument(pdfOptions);
                // Fetch while the paper animates in, instead of leaving a dead click.
                // Handle rejection immediately even if the animation is still running.
                const loaded=reusable?Promise.resolve({pdf:this.cachedDocument.pdf}):this.task.promise.then(pdf=>({pdf}),error=>({error}));
                await this.animate(true);
                if(this.version!==requestVersion)return;
                this.closeButton.focus({preventScroll:true});
                const result=await loaded;
                if(this.version!==requestVersion){if(result.pdf && result.pdf!==this.cachedDocument?.pdf)await result.pdf.destroy();return;}
                if(result.error)throw result.error;
                const pdf=result.pdf;
                this.pdf=pdf;
                const image=this.firstPages.get(this.url);
                if(reusable && image && image.expires>Date.now() && image.viewportWidth===document.documentElement.clientWidth && image.viewportHeight===window.innerHeight){
                    this.pageNumber=1;this.pageLabel.textContent=`1 / ${pdf.numPages}`;
                    this.prev.disabled=true;this.next.disabled=pdf.numPages<=1;
                    this.paper.setAttribute('aria-label',`PDF page 1 of ${pdf.numPages}`);
                    this.text.textContent=image.text||'';
                }else await this.renderPage(1);
                if(this.version!==requestVersion)return;
                if(this.cachedDocument?.task!==this.task){
                    this.cachedDocument?.task.destroy().catch(()=>{});
                    this.cachedDocument={url:this.url,task:this.task,pdf,expires:Date.now()+300000};
                }
                this.dialog.removeAttribute('aria-busy');
                this.setPhase('open');this.closeButton.focus({preventScroll:true});this.live.textContent=`${title} preview opened. Page 1 of ${pdf.numPages}.`;
            } catch(error) {
                if(this.version!==requestVersion || this.disposed)return;
                this.overlay.hidden=false;this.dialog.style.visibility='';
                if(!this.background)this.lockBackground();
                this.paper.hidden=true;this.text.textContent='';this.error.hidden=false;
                this.dialog.removeAttribute('aria-busy');
                this.error.textContent='This PDF could not be previewed. You can still use Open PDF to view it in a new tab.';
                this.pageLabel.textContent='Preview unavailable';this.prev.disabled=true;this.next.disabled=true;
                this.setPhase('open');this.closeButton.focus({preventScroll:true});this.live.textContent='PDF preview unavailable.';
                this.options.onError?.(error);
            } finally {
                button?.removeAttribute('aria-busy');
                if(this.pendingClose && this.version===requestVersion){this.pendingClose=false;this.close();}
            }
        }
        pageSize(base) {
            const padding=matchMedia('(max-width: 480px)').matches?24:32;
            const width=Math.max(100,this.dialog.clientWidth-padding);
            const chrome=this.overlay.querySelector('.bpq-header').offsetHeight+this.overlay.querySelector('.bpq-footer').offsetHeight;
            const height=Math.max(100,window.innerHeight-(padding===24?24:40)-chrome-padding-4);
            return Math.min(width/base.width,height/base.height);
        }
        drawLoadingPage() {
            let cached=this.firstPages.get(this.url);
            if(cached && cached.expires<=Date.now()){this.firstPages.delete(this.url);cached=null;}
            const base=cached?{width:cached.canvas.width,height:cached.canvas.height}:{width:595,height:842};
            const scale=this.pageSize(base);
            const width=Math.round(base.width*scale),height=Math.round(base.height*scale);
            this.paper.width=cached?cached.canvas.width:width;this.paper.height=cached?cached.canvas.height:height;
            this.paper.style.width=`${width}px`;this.paper.style.height=`${height}px`;
            this.paper.setAttribute('aria-label','Loading PDF preview');
            const context=this.paper.getContext('2d');
            if(cached){
                context.drawImage(cached.canvas,0,0);
                this.firstPages.delete(this.url);this.firstPages.set(this.url,cached);
            }else{
                context.fillStyle='#fff';context.fillRect(0,0,width,height);
                context.fillStyle='#eee8df';
                context.fillRect(width*.2,height*.12,width*.6,5);
                for(let i=0;i<9;i++)context.fillRect(width*.13,height*(.23+i*.048),width*(i%3===2?.53:.74),3);
            }
            this.pageLabel.textContent='Loading…';this.prev.disabled=true;this.next.disabled=true;
        }
        async renderPage(number) {
            const pdf=this.pdf,version=this.version;
            const page=await pdf.getPage(number), base=page.getViewport({scale:1});
            if(this.version!==version)return;
            const viewport=page.getViewport({scale:this.pageSize(base)});
            const pixelScale=Math.min(2,Math.max(1,devicePixelRatio||1));
            // Render offscreen and swap once complete; no partially drawn PDF flicker.
            const surface=document.createElement('canvas');
            surface.width=Math.ceil(viewport.width*pixelScale);surface.height=Math.ceil(viewport.height*pixelScale);
            this.overlay.querySelector('.bpq-paper-wrap').style.minHeight='0';
            this.prev.disabled=true;this.next.disabled=true;
            this.renderTask=page.render({canvasContext:surface.getContext('2d'),viewport,transform:[pixelScale,0,0,pixelScale,0,0],background:'#ffffff'});
            await this.renderTask.promise;this.renderTask=null;
            if(this.version!==version)return;
            this.paper.width=surface.width;this.paper.height=surface.height;
            this.paper.style.width=`${viewport.width}px`;this.paper.style.height=`${viewport.height}px`;
            this.paper.getContext('2d').drawImage(surface,0,0);
            if(number===1){
                this.firstPages.delete(this.url);
                this.firstPages.set(this.url,{canvas:surface,expires:Date.now()+300000,viewportWidth:document.documentElement.clientWidth,viewportHeight:window.innerHeight});
                // Retain at most two first pages and eight MB of pixel data.
                while(this.firstPages.size>2 || [...this.firstPages.values()].reduce((sum,item)=>sum+item.canvas.width*item.canvas.height*4,0)>8*1024*1024)this.firstPages.delete(this.firstPages.keys().next().value);
            }
            if(!matchMedia('(prefers-reduced-motion: reduce)').matches)this.paper.animate([{opacity:.35},{opacity:1}],{duration:160,easing:'ease-out'});
            this.pageNumber=number;this.pageLabel.textContent=`${number} / ${this.pdf.numPages}`;
            this.prev.disabled=number<=1;this.next.disabled=number>=this.pdf.numPages;
            this.paper.setAttribute('aria-label',`PDF page ${number} of ${this.pdf.numPages}`);
            // The text alternative should not delay displaying the finished image.
            page.getTextContent().then(text=>{
                if(this.version===version && this.pdf===pdf && this.pageNumber===number){
                    this.text.textContent=text.items.map(item=>item.str||'').join(' ');
                    if(number===1 && this.firstPages.has(this.url))this.firstPages.get(this.url).text=this.text.textContent;
                }
            }).catch(()=>{});
        }
        async refreshPage(){
            if(this.phase!=='open' || !this.pdf)return;
            this.setPhase('turning');const version=this.version;
            try{await this.renderPage(this.pageNumber);}catch(error){if(this.version===version)this.options.onError?.(error);}
            finally{if(this.version===version){this.setPhase('open');if(this.pendingClose){this.pendingClose=false;this.close();}}}
        }
        async turn(direction){
            if(this.phase!=='open' || !this.pdf)return;
            const number=this.pageNumber+direction;if(number<1 || number>this.pdf.numPages)return;
            this.setPhase('turning');const version=this.version;
            try{await this.renderPage(number);if(this.version===version)this.live.textContent=`Page ${number} of ${this.pdf.numPages}.`;}
            catch(error){if(this.version===version){this.error.hidden=false;this.error.textContent='This page could not be rendered. Try Open PDF.';this.options.onError?.(error);}}
            finally{if(this.version===version){this.setPhase('open');if(this.pendingClose){this.pendingClose=false;this.close();}}}
        }
        async animate(opening){
            try{
                if(this.motion && this.trigger?.isConnected)await this.motion.run({element:this.dialog,trigger:this.trigger,overlay:this.overlay,veil:this.veil,opening,duration:Math.max(0,Number(this.options.duration)||0)});
            }catch(error){this.overlay.querySelector('.bpq-motion').hidden=true;this.options.onError?.(error);}
            finally{this.dialog.style.visibility='';}
        }
        async close(){
            if(this.phase==='closed' || this.phase==='closing')return;
            if(this.phase==='opening' || this.phase==='turning'){this.pendingClose=true;return;}
            if(this.phase==='loading'){++this.version;this.reset();this.live.textContent='PDF preview closed.';return;}
            this.setPhase('closing');await this.animate(false);++this.version;this.reset();this.live.textContent='PDF preview closed.';
        }
        reset(){
            clearTimeout(this.resizeTimer);this.motion?.cancel();this.renderTask?.cancel();this.renderTask=null;
            this.overlay.hidden=true;this.dialog.style.visibility='';this.unlockBackground();this.setPhase('closed');
            this.dialog.removeAttribute('aria-busy');
            if(this.task && this.task!==this.cachedDocument?.task)this.task.destroy().catch(()=>{});
            this.task=null;this.pdf=null;this.trigger?.removeAttribute('aria-busy');
            const focus=this.trigger?.isConnected?this.trigger:this.previousFocus;if(focus?.isConnected)focus.focus({preventScroll:true});
            this.paper.width=0;this.paper.height=0;this.text.textContent='';
        }
        setDuration(milliseconds){this.options.duration=Math.max(0,Math.min(1500,Number(milliseconds)||0));}
        destroy(){if(this.disposed)return;this.disposed=true;++this.version;this.abort.abort();this.reset();this.cachedDocument?.task.destroy().catch(()=>{});this.cachedDocument=null;this.firstPages.clear();this.motion?.destroy();this.overlay.remove();this.live.remove();}
    }
    window.BookshelfPyqPreview={create:options=>new PyqPreview(options)};
})();
