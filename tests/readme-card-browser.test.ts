import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('README layout, linked-image event propagation and independent Tech Stack width', {
  skip: process.env.RUN_README_CARD_BROWSER !== '1' && process.env.BUILD_README_CARD_BROWSER !== '1', timeout: 30_000,
}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'weave-readme-card-'));
  const { build } = await import('esbuild');
  await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React,{useState,useLayoutEffect}from'react';import{createRoot}from'react-dom/client';
    import ReadmeCard from './src/components/home/ReadmeCard';
    import{ReadmePopup}from'./src/components/home/ReadmePopup';
    import{RepositoryScreen}from'./src/components/home/RepositoryScreen';
    import{QueryClient,QueryClientProvider}from'@tanstack/react-query';
    const client=new QueryClient();
    const params=new URLSearchParams(location.search);
    window.fixture={externalLinks:[],status:'pending',error:false,compact:false,active:true,opens:0,summaries:0,retries:0,shares:0,insets:{top:0,bottom:0,left:Number(params.get('left')||0),right:Number(params.get('right')||0)}};
    function Fixture(){const[revision,update]=useState(0);window.fixture.refresh=()=>update(x=>x+1);useLayoutEffect(()=>{document.getElementById('card-frame').dataset.revision=String(revision);},[revision]);
      const repository={id:'repo',contentVersion:4,name:'Books',fullName:'Tarun/Books',description:'Unverified description fallback',readmeSummary:'Unverified description fallback',summarySource:'description_fallback',readmeFull:'# Raw README sentinel',githubUrl:'https://github.com/Tarun/Books',readmeSourcePath:'README.md',readmeDefaultBranch:'main',readmeBaseUrl:null,owner:'Tarun',stats:{stars:12,views:1,forks:0,likes:0,dislikes:0,comments:0,saves:0},languages:params.has('stack')?['React','TypeScript','PostgreSQL','Docker','Rust']:[],topics:[]};
      if(params.has('topics'))Object.assign(repository,{description:'Tools, articles, etc. related to mobile testing.',topics:['android','mobile-testing']});
      if(params.has('reader'))Object.assign(repository,{
        name:'postgres-database-rollback-migration-helper',owner:'a-really-long-github-username',
        description:'Review PostgreSQL migrations and catch risky queries before you deploy. Review changes across branches, inspect schema drift with your team and automatically catch issues during code review.',
        summarySource:'generated',readmeSummary:'Inspect changes before they reach production. Compare two database schemas, flag locks and slow operations, and share a migration plan your team can review in a pull request.',
      });
      if(params.has('preview'))Object.assign(repository,{languages:['TypeScript','Shell'],languageBreakdown:[{name:'TypeScript',percentage:75},{name:'Shell',percentage:25}],summarySource:'generated',readmeSummary:'Forward CloudWatch logs with NR_LAMBDA_LOG_GROUP_PREFIX and configure an AWS Serverless application for infrastructure integrations.',readmeFull:'![Community Project screenshot](https://github.com/newrelic/open-source-office/raw/master/examples/categories/images/Community_Project.png)'});
      if(params.has('deferred'))Object.assign(repository,{readmeFull:null,contentHash:'v4',readmeMediaManifest:{content_version:4,content_hash:'v4',readme_available:true,
        poster:{alt:'Dashboard screenshot',url:'https://github.com/org/project/assets/72076328/bd6ea757-64de-486e-bd67-cd3a9fac8580'},images:[],
      }});
      if(params.has('summary-images'))return <ReadmePopup isVisible onClose={()=>{}} title="Reader" contentKind="summary"
        readmeText="Project overview" mediaMarkdown={'![Open to contributions](./status.png)\\n![Small](./tiny.png)\\n![Product](./screen.png)'}
        readmeSource={{fullName:'fixture/manual',readmeDefaultBranch:'main'}}/>;
      if(params.has('long-reader'))return <ReadmePopup isVisible onClose={()=>{}} title="Reader" contentKind="readme"
        readmeText={'# Start of manual\\n\\n' + 'A paragraph about testing this project. '.repeat(16).concat('\\n\\n').repeat(36)
          + '## Final section\\n\\n[Open final reference](https://example.com/final)'}
        readmeSource={{fullName:'fixture/manual'}}/>;
      if(params.has('linked-image'))return <ReadmePopup isVisible onClose={()=>{}} title="Linked image regression" contentKind="readme"
        readmeText={'# Original README\\n[![Gitter](https://badges.gitter.im/practical-tutorials/community.svg)](https://gitter.im/practical-tutorials/community) [![Link rot sweep](https://github.com/practical-tutorials/project-based-learning/actions/workflows/link-rot.yml/badge.svg)](https://github.com/practical-tutorials/project-based-learning/actions/workflows/link-rot.yml)\\n\\n[![Architecture](https://cdn.example.com/diagram.png)](https://example.com/project)\\n\\n[External project](https://example.com/project)'}
        readmeSource={{fullName:'fixture/project'}}/>;
      const actions={onReadFullPress:()=>window.fixture.summaries++,onOpenReadme:()=>window.fixture.opens++};
      return params.has('parent')?<RepositoryScreen repository={repository} isActive={window.fixture.active} pageWidth={innerWidth} pageHeight={innerHeight-(64+12)} {...actions} onSavePress={()=>{}} onSharePress={()=>window.fixture.shares++} onCommentPress={()=>{}}/>:<ReadmeCard repository={repository} availableWidth={innerWidth-40} compact={window.fixture.compact} isActive={window.fixture.active} {...actions}/>;}

    createRoot(document.getElementById('card-frame')).render(<QueryClientProvider client={client}><Fixture/></QueryClientProvider>);
  `}, outfile:path.join(directory,'bundle.js'),bundle:true,platform:'browser',format:'iife',jsx:'automatic',resolveExtensions:['.web.tsx','.tsx','.web.ts','.ts','.web.js','.js','.json'],loader:{'.js':'jsx','.css':'empty'},
    alias:{'react-native':'react-native-web'},define:{'process.env.NODE_ENV':'"development"','__DEV__':'true'},
    plugins:[{name:'summary-transport-and-motion',setup(builder){
      builder.onResolve({filter:/keyboard-layout$|^expo-blur$|\/ReadmeImagePopup$|\/ReadmeVideoPopup$|readme-external-link$/},args=>({path:args.path,namespace:'readme-media-boundary'}));
      builder.onLoad({filter:/.*/,namespace:'readme-media-boundary'},args=>({contents:args.path.endsWith('keyboard-layout')?
        "export {View as KeyboardSurface} from 'react-native';":args.path==='expo-blur'?
        "export {View as BlurView} from 'react-native';":args.path.includes('readme-external-link')?
        "export const openReadmeExternalLink=href=>{window.fixture.externalLinks.push(href);document.body.dataset.externalLinks=JSON.stringify(window.fixture.externalLinks);};":
        `import React from'react';export const ${args.path.includes('ReadmeImagePopup')?'ReadmeImagePopup':'ReadmeVideoPopup'}=({url,onClose})=>React.createElement('section',{'aria-label':'README image viewer','data-url':url},React.createElement('button',{'aria-label':'Close fixture image',onClick:onClose},'Close image'));`,resolveDir:process.cwd()}));
      builder.onResolve({filter:/store\/AuthContext$|^react-native-safe-area-context$|\/follow-button$|^react-native-gesture-handler$/},args=>({path:args.path,namespace:'parent-boundary'}));
      builder.onLoad({filter:/.*/,namespace:'parent-boundary'},args=>({contents:args.path.includes('AuthContext')?"export const useAuth=()=>({user:{user_id:'viewer'}});":args.path==='react-native-safe-area-context'?"export const useSafeAreaInsets=()=>window.fixture.insets;":args.path.includes('follow-button')?"export const FollowButton=()=>null;":"const chain=new Proxy({},{get:()=>()=>chain});export const Gesture={Native:()=>chain,Tap:()=>chain};export const GestureDetector=({children})=>children;"}));
      builder.onResolve({filter:/use-repository-readme-summary$|^react-native-reanimated$|^expo-image$/},args=>({path:args.path,namespace:'fixture'}));
      builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path.includes('use-repository-readme-summary')?
        "export const useRepositoryReadmeSummary=()=>({digest:window.fixture.digest,data:{summary:window.fixture.digest,status:window.fixture.status,content_version:window.fixture.version,excerpt:window.fixture.excerpt,poster:window.fixture.poster},canCheck:window.fixture.error||window.fixture.status==='failed',isError:window.fixture.error,isLoading:window.fixture.status==='loading',refetch:()=>window.fixture.retries++});":
        args.path==='react-native-reanimated'?"export const useReducedMotion=()=>true;":
        `import React from'react';import{View}from'react-native';export function Image({source,style,onLoad,loading,priority}){return React.createElement(View,{style},React.createElement('img',{'data-source':source.uri,loading,fetchPriority:priority,src:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="160" height="90"/%3E',style:{width:'100%',height:'100%'},onLoad:()=>onLoad?.({source:source.uri.endsWith('tiny.png')?{width:160,height:20}:{width:960,height:540}})}));}`,resolveDir:process.cwd()}));
    }}]});
  if(process.env.RUN_README_CARD_BROWSER!=='1'){
    await rm(directory,{recursive:true,force:true});
    t.skip('RN Web fixture built only; browser layout, input and native behavior were not executed');
    return;
  }
  const server=createServer(async(req,res)=>{
    if(req.url?.startsWith('/font-')){res.setHeader('Content-Type','font/ttf');res.end(await readFile('assets/fonts/NataSans-'+req.url.slice(6)+'.ttf'));return;}
    if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');res.end(await readFile(path.join(directory,'bundle.js')));return;}
    const parent=new URL(req.url??'/', 'http://fixture').searchParams.has('parent');
    res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>@font-face{font-family:NataSans-Regular;src:url(/font-Regular)}@font-face{font-family:NataSans-Bold;src:url(/font-Bold)}@font-face{font-family:NataSans-SemiBold;src:url(/font-SemiBold)}body{margin:0;background:black;color:white}#card-frame{height:360px;margin:20px;display:flex;flex-direction:column}</style><main id="card-frame" style="' + (parent ? 'height:calc(100dvh - 76px);margin:0' : '') + '"></main><script src="/bundle.js"></script>');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  const chrome = spawn(process.env.CHROMIUM_BIN ?? 'chromium', ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
    '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${path.join(directory, 'chrome')}`, 'about:blank'], { stdio: 'ignore' });
  let spawnError: Error | undefined; chrome.on('error', error => { spawnError = error; });
  let socket: WebSocket | undefined;
  t.after(async () => {
    socket?.close();
    if (chrome.exitCode === null && chrome.signalCode === null && !spawnError) { const exited = once(chrome, 'exit'); chrome.kill('SIGKILL'); await exited; }
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  let port: string | undefined;
  for (let n = 0; n < 100; n++) {
    if (spawnError) throw spawnError;
    try { port = (await readFile(path.join(directory, 'chrome/DevToolsActivePort'), 'utf8')).split('\n')[0]; break; }
    catch { await new Promise(resolve => setTimeout(resolve, 50)); }
  }
  assert.ok(port);
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json() as { webSocketDebuggerUrl: string };
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => { socket!.onopen = () => resolve(); socket!.onerror = reject; });
  let sequence = 0;
  const pending = new Map<number, (value: any) => void>();
  socket.onmessage = message => { const value = JSON.parse(String(message.data)); pending.get(value.id)?.(value); pending.delete(value.id); };
  const send = (method: string, params = {}) => new Promise<any>(resolve => {
    const id = ++sequence; pending.set(id, resolve); socket!.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression: string) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true });
    assert.ok(!result.result?.exceptionDetails, JSON.stringify(result));
    return result.result?.result?.value;
  };
  const until = async (expression: string) => {
    for (let n = 0; n < 100; n++) { if (await evaluate(expression)) return; await new Promise(resolve => setTimeout(resolve, 25)); }
    assert.fail(`Browser state did not settle: ${expression}\n${await evaluate('document.body?.innerText')}`);
  };
  const click = async (label: string) => { await until(`Boolean(document.querySelector('[aria-label="${label}"]'))`); await evaluate(`document.querySelector('[aria-label="${label}"]').click()`); };
  const pointerClick = async (label: string) => {
    const point=await evaluate(`(()=>{const button=[...document.querySelectorAll('[aria-label="${label}"]')].at(-1);button.scrollIntoView({block:'nearest'});const r=button.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    assert.equal(await evaluate(`document.elementFromPoint(${point.x},${point.y})?.closest('[role="button"]')?.getAttribute('aria-label')`),label,'the intended control, not an overlapping sibling, owns the touch');
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
  };

  await send('Page.enable');
  for (const width of [1024,390]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
    await send('Page.navigate',{url:`http://127.0.0.1:${address.port}/?summary-images=1&width=${width}`});
    await until(`document.querySelector('img[data-source$="screen.png"]')?.complete && !document.querySelector('[aria-label="Enlarge README image: Small"]')`);
    assert.equal(await evaluate(`document.querySelectorAll('[aria-label^="Enlarge README image:"]').length`),1);
    await pointerClick('Enlarge README image: Product');
    await until(`Boolean(document.querySelector('[aria-label="README image viewer"]'))`);
    await click('Close fixture image');
  }
  await send('Emulation.clearDeviceMetricsOverride');
  await send('Page.navigate',{url:`http://127.0.0.1:${address.port}/?linked-image=1`});
  await until(`Boolean(document.querySelector('[aria-label="Enlarge README image: Architecture"]'))`);
  assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="Enlarge README image: Architecture"]').closest('[role="link"]'))`),true,'the real HTML renderer must retain the surrounding link');
  assert.equal(await evaluate(`document.querySelectorAll('[aria-label^="Enlarge README image:"]').length`),1);
  assert.equal(await evaluate(`document.querySelectorAll('[role="link"]').length`),2);
  await pointerClick('Enlarge README image: Architecture');
  await until(`Boolean(document.querySelector('[aria-label="README image viewer"]'))`);
  assert.equal(await evaluate(`document.querySelector('[aria-label="README image viewer"]').dataset.url`),'https://cdn.example.com/diagram.png');
  assert.deepEqual(await evaluate('window.fixture.externalLinks'),[],'an actual bubbling image press cannot open the surrounding link');
  await click('Close fixture image');
  await until(`!document.querySelector('[aria-label="README image viewer"]')`);
  await evaluate(`document.querySelectorAll('[role="link"]')[1].click()`);
  assert.deepEqual(await evaluate('window.fixture.externalLinks'),['https://example.com/project'],'the real link still reaches the external-navigation boundary');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await send('Page.navigate',{url:`http://127.0.0.1:${address.port}/?long-reader=1`});
  await until('document.body?.innerText.includes("Start of manual")');
  assert.equal(await evaluate('document.body.innerText.includes("Final section")'),false);
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:195,y:400,deltaX:0,deltaY:300});
  await until(`[...document.querySelectorAll('div')].some(node=>node.scrollTop>0)`);
  const beforePageDown = await evaluate('document.activeElement.scrollTop');
  await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'PageDown',code:'PageDown',windowsVirtualKeyCode:34});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'PageDown',code:'PageDown',windowsVirtualKeyCode:34});
  await until(`document.activeElement.scrollTop > ${beforePageDown}`);
  await until(`(() => {
    const reader = [...document.querySelectorAll('div')].find(node =>
      ['scroll','auto'].includes(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight);
    if (!reader) return false;
    reader.scrollTop += reader.clientHeight;
    const link = [...reader.querySelectorAll('[role="link"]')].find(node => node.textContent.includes('Open final reference'));
    if (!link) return false;
    const rect = link.getBoundingClientRect();
    return rect.top >= reader.getBoundingClientRect().top && rect.bottom <= reader.getBoundingClientRect().bottom;
  })()`);
  await evaluate(`[...document.querySelectorAll('[role="link"]')].find(node => node.textContent.includes('Open final reference')).click()`);
  await until(`window.fixture.externalLinks.includes('https://example.com/final')`);
  for(const width of [360,412]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:915,deviceScaleFactor:1,mobile:true});
    await send('Page.navigate',{url:`http://127.0.0.1:${address.port}/?parent=1&preview=1&stack=1${width===412?'&deferred=1':''}`});
    await until(`Boolean(document.querySelector('[aria-label="Read more about Books"]'))`);
    // The button mounts before onLayout measures the space for an image.
    if (width === 412) await until(`[...document.images].some(image =>
      image.dataset.source?.includes('/org/project/assets/') && image.complete && image.getBoundingClientRect().height >= 56)`);
    const layout=await evaluate(`(()=>{
      const box=label=>document.querySelector('[aria-label="'+label+'"]').getBoundingClientRect();
      const stack=[...document.querySelectorAll('[dir="auto"]')].find(n=>n.textContent==='TECH STACK').parentElement.parentElement;
      const bar=stack.children[1];
      return {images:document.images.length,colors:[...bar.children].map(node=>getComputedStyle(node).backgroundColor),
        title:box('View Books repository details').bottom,summary:box('README summary').top,
        open:box('Open README for Books').bottom,stack:stack.getBoundingClientRect().top,
        share:bar.firstElementChild.getBoundingClientRect().width/bar.getBoundingClientRect().width};
    })()`);
    assert.equal(layout.images,width===412?1:0,'use one current GitHub image with the generated summary, never the community badge');
    if (width === 412) {
      await evaluate(`window.fixture.version=5;window.fixture.digest={content_version:5,content_hash:'v5',overview:'A newly generated project overview.'};window.fixture.refresh()`);
      await until(`document.body.innerText.includes('A newly generated project overview.')`);
      assert.equal(await evaluate('document.images.length'), 0, 'a refreshed summary must not keep the old screenshot');
      await evaluate(`window.fixture.poster={url:'https://raw.githubusercontent.com/books/app/main/new.png',alt:'New screenshot'};window.fixture.refresh()`);
      await until(`Boolean(document.querySelector('img[data-source$="/new.png"]'))`);
      assert.equal(await evaluate('document.images.length'), 1);
    }
    assert.deepEqual(layout.colors,['rgb(49, 120, 198)','rgb(137, 224, 81)']);
    assert.ok(layout.title<=layout.summary && layout.open<=layout.stack && Math.abs(layout.share-.75)<.01,JSON.stringify(layout));
  }
  for(const [width,height]of[[412,915],[1280,900]]){
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<500});
    await send('Page.navigate',{url:`http://127.0.0.1:${address.port}`});
    await until('Boolean(window.fixture?.refresh)');
    await send('Runtime.evaluate',{expression:'document.fonts.ready',awaitPromise:true});
    for(const compact of [false,true])for(const status of ['pending','processing','failed','error']){
      const revision=await evaluate(`Number(document.getElementById('card-frame').dataset.revision)+1`);
      await evaluate(`Object.assign(window.fixture,{compact:${compact},status:'${status}',error:${status==='error'}});window.fixture.refresh()`);
      await until(`document.getElementById('card-frame').dataset.revision==='${revision}'`);
      const bounds=await evaluate(`(()=>{const card=document.getElementById('card-frame').firstElementChild,r=card.getBoundingClientRect();return{height:r.height,width:r.width,overflow:document.documentElement.scrollWidth>innerWidth};})()`);
      assert.ok(bounds.height>100,`README header, status and action must fit: ${JSON.stringify({width,compact,status,bounds})}`);
      assert.equal(bounds.overflow,false);
      const action=await evaluate(`(()=>{const card=document.getElementById('card-frame').firstElementChild.getBoundingClientRect(),button=document.querySelector('[aria-label="Open README for Books"]')?.getBoundingClientRect();return button?{height:button.height,inside:button.top>=card.top&&button.bottom<=card.bottom}:null;})()`);
      assert.ok(action?.height>=44&&action.inside,'original README action is visible inside the card with a full touch target');
      if(status==='failed')assert.equal(await evaluate('document.body.innerText.includes("README summary unavailable.")'),true);
      assert.equal(await evaluate('document.body.innerText.includes("Raw README sentinel")'),false,'raw README is never presented as a summary');
      assert.equal(await evaluate('document.body.innerText.includes("Unverified description fallback")'),false);
      await click('Open README for Books');
      if(status==='failed'||status==='error')await click('Check README summary again');
    }
    assert.equal(await evaluate('window.fixture.opens'),8);
    assert.equal(await evaluate('window.fixture.summaries'),0,'canonical README action does not open summary popup');
    assert.equal(await evaluate('window.fixture.retries'),4);
    await evaluate(`Object.assign(window.fixture,{status:'pending',compact:innerWidth<500,error:false,version:4,poster:{url:'https://raw.githubusercontent.com/books/app/main/screenshot.png',alt:'Books screenshot'},excerpt:'Readers can compare editions before saving a book to their library.'});window.fixture.refresh()`);
    await until(`Boolean(document.querySelector('[aria-label="README excerpt"]'))`);
    assert.ok(await evaluate('document.body.innerText.includes("Readers can compare editions")'));
    assert.equal(await evaluate('document.querySelectorAll("img[data-source*=screenshot]").length'),1);
    assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="Read more about Books"]'))`),false);
    await click('Open README for Books');
    assert.equal(await evaluate('window.fixture.opens'),9);
    await evaluate('window.fixture.version=5;window.fixture.refresh()');
    await until(`Boolean(document.querySelector('[aria-label="README summary"]'))`);
    assert.equal(await evaluate('document.body.innerText.includes("Readers can compare editions")'),false);
    assert.equal(await evaluate('document.querySelectorAll("img[data-source*=screenshot]").length'),0);
  }
  // Match the web tab bar: 64px plus its 12px minimum bottom inset.
  // At zero safe-area insets, these short viewports allocate 492–644px to a feed page.
  for(const [width,height]of[[320,568],[360,640],[412,720]]){
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
    await send('Page.navigate',{url:`http://127.0.0.1:${address.port}/?parent=1`});
    await until('Boolean(window.fixture?.refresh)');
    await send('Runtime.evaluate',{expression:'document.fonts.ready',awaitPromise:true});
    for(const status of ['failed','error']){
      const revision=await evaluate(`Number(document.getElementById('card-frame').dataset.revision)+1`);
      await evaluate(`Object.assign(window.fixture,{status:'${status}',error:${status==='error'}});window.fixture.refresh()`);
      await until(`document.getElementById('card-frame').dataset.revision==='${revision}'`);
      const bounds=await evaluate(`(()=>{const labels=['Open README for Books','Check README summary again'];return labels.map(label=>{const n=document.querySelector('[aria-label="'+label+'"]'),r=n?.getBoundingClientRect();let card=n?.parentElement;while(card&&getComputedStyle(card).overflow!=='hidden')card=card.parentElement;const c=card?.getBoundingClientRect();return{label,height:r?.height,top:r?.top,bottom:r?.bottom,cardTop:c?.top,cardBottom:c?.bottom,visible:r&&c&&r.top>=c.top&&r.bottom<=c.bottom&&r.bottom<=innerHeight-76&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('[aria-label]')===n};});})()`);
      assert.ok(bounds.every(action=>action.height>=44&&action.visible),JSON.stringify({width,height,status,bounds}));
      await click('Open README for Books');await click('Check README summary again');
    }
    t.diagnostic(JSON.stringify({parent:'RepositoryScreen',width,height,pageHeight:height-76,failedAndErrorActions:'visible and clickable'}));
    assert.equal(await evaluate('window.fixture.opens'),2);assert.equal(await evaluate('window.fixture.retries'),2);
  }
  const afterLayout = () => send('Runtime.evaluate', {
    expression:'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))', awaitPromise:true,
  });
  // Exercise CSS enlargement separately from the emulator's native font scale.
  const enlargeText = async (scale: number) => {
    await evaluate(`document.querySelectorAll('#card-frame [dir="auto"]').forEach(node=>{
      const {fontSize, lineHeight} = getComputedStyle(node);
      node.style.fontSize=parseFloat(fontSize)*${scale}+'px';
      node.style.lineHeight=parseFloat(lineHeight)*${scale}+'px';
    })`);
    await afterLayout();
  };
  for(const {width,height,left=0,right=0,textScale=1}of[
    {width:320,height:568},
    {width:412,height:915},
    {width:412,height:915,textScale:1.5},
    {width:900,height:900,left:32,right:24},
  ]){
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<500});
    await send('Page.navigate',{url:`http://127.0.0.1:${address.port}/?parent=1&stack=1&left=${left}&right=${right}`});
    await until('Boolean(window.fixture?.refresh)');
    await send('Runtime.evaluate',{expression:'document.fonts.ready',awaitPromise:true});
    if (textScale>1) await enlargeText(textScale);
    const bounds=await evaluate(`(()=>{
      const texts=[...document.querySelectorAll('#card-frame [dir="auto"]')];
      const stack=texts.find(n=>n.textContent==='TECH STACK').parentElement.parentElement.getBoundingClientRect();
      const summary=document.querySelector('[aria-label="README summary"]').parentElement.parentElement.parentElement.getBoundingClientRect();
      const actions=['Like repository','Open comments','Save repository','Share repository']
        .map(label=>document.querySelector('[aria-label="'+label+'"]').getBoundingClientRect());
      const gaps=actions.slice(1).map((action,i)=>action.top-actions[i].bottom);
      const title=document.querySelector('[aria-label="View Books repository details"]').getBoundingClientRect();
      const stats=document.querySelector('[aria-label="12 GitHub stars"]')?.parentElement.getBoundingClientRect();
      const owner=document.querySelector('[aria-label^="View Tarun"]').getBoundingClientRect();
      const less=texts.find(node=>node.textContent==='Not interested').closest('[role="button"]').getBoundingClientRect();
      const purpose=texts.find(node=>node.textContent==='Unverified description fallback').getBoundingClientRect();
      return{ownerTop:owner.top,lessTop:less.top,lessBottom:less.bottom,titleTop:title.top,statsTop:stats?.top,detailsBottom:stats?.bottom??title.bottom,purposeBottom:purpose.bottom,stack:{top:stack.top,left:stack.left,right:stack.right,width:stack.width,bottom:stack.bottom},summaryWidth:summary.width,summaryTop:summary.top,summaryBottom:summary.bottom,railBottom:actions[3].bottom,railTop:actions[0].top,gaps,overflow:document.documentElement.scrollWidth>innerWidth};
    })()`);
    assert.ok(bounds.titleTop<bounds.purposeBottom&&bounds.purposeBottom<=bounds.summaryTop,'title and purpose precede the README');
    assert.ok(bounds.stack.width>bounds.summaryWidth+30,'Tech Stack does not inherit the README/action-rail width reservation');
    assert.ok(bounds.stack.left>=left&&bounds.stack.right<=width-right,'Tech Stack stays within horizontal safe areas');
    if (width===900) assert.ok(bounds.statsTop>=bounds.purposeBottom,'project stats follow the description');
    assert.ok(bounds.summaryTop>=bounds.detailsBottom && bounds.railTop>=bounds.detailsBottom,'the project details stay above the summary and actions');
    assert.ok(bounds.gaps.every((gap:number)=>gap>=0&&gap<=16),'feed actions stay close without overlapping on tall screens');
    assert.ok(bounds.stack.top>=Math.max(bounds.summaryBottom,bounds.railBottom)&&bounds.stack.bottom<=bounds.ownerTop,'tech stack fits between the reader and owner');
    assert.ok(bounds.stack.top - bounds.railBottom <= 16, 'Share stays just above the tech stack on tall screens');
    assert.ok(bounds.ownerTop>(height-76)/2&&bounds.lessTop>(height-76)/2,'owner and feed controls stay in the lower half');
    assert.ok(bounds.lessBottom<=height-76,'Not interested stays above the tab bar');
    assert.equal(bounds.overflow,false);
    await pointerClick('Share repository');
    assert.equal(await evaluate('window.fixture.shares'),1);
    t.diagnostic(JSON.stringify({width,height,left,right,textScale,stackAndRail:'separate hit regions'}));
  }
  await send('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:true});
  await send('Page.navigate',{url:`http://127.0.0.1:${address.port}/?parent=1&topics=1`});
  await until('Boolean(window.fixture?.refresh)');
  await afterLayout();
  const resource = await evaluate('document.body.innerText');
  assert.match(resource, /etc\. related to mobile testing/);
  assert.match(resource, /TOPICS/);
  assert.match(resource, /mobile-testing/);
  assert.doesNotMatch(resource, /TECH STACK|Summary in progress/);
  // A long introduction previously pushed the summary and the last actions off a 360 × 780 phone.
  await send('Emulation.setDeviceMetricsOverride',{width:360,height:780,deviceScaleFactor:1,mobile:true});
  await send('Page.navigate',{url:`http://127.0.0.1:${address.port}/?parent=1&stack=1&reader=1`});
  await until('Boolean(window.fixture?.refresh)');
  await send('Runtime.evaluate',{expression:'document.fonts.ready',awaitPromise:true});
  await afterLayout();
  const reading = await evaluate(`(()=>{
    const text = prefix => [...document.querySelectorAll('#card-frame [dir="auto"]')].find(n=>n.textContent.startsWith(prefix));
    const purpose = text('Review PostgreSQL'), summary = text('Inspect changes'), r = summary.getBoundingClientRect();
    const line = parseFloat(getComputedStyle(summary).lineHeight);
    return {
      oneLine: purpose.clientHeight <= parseFloat(getComputedStyle(purpose).lineHeight)+1,
      visibleLines: Math.floor(r.height/line),
      lastLineVisible: summary.contains(document.elementFromPoint(r.x+10,r.bottom-line/2)),
      beforeStack: r.bottom <= text('TECH STACK').getBoundingClientRect().top,
    };
  })()`);
  assert.ok(reading.oneLine && reading.visibleLines>=6 && reading.lastLineVisible && reading.beforeStack,JSON.stringify(reading));
  const checkReaderActions = async (clicks: number) => {
    await pointerClick('Read more about postgres-database-rollback-migration-helper');
    await pointerClick('Open README for postgres-database-rollback-migration-helper');
    await pointerClick('Share repository');
    assert.deepEqual(await evaluate('[window.fixture.summaries, window.fixture.opens, window.fixture.shares]'),[clicks,clicks,clicks]);
  };
  await checkReaderActions(1);

  // Enlarging text on a portrait phone must preserve the summary and its controls.
  await enlargeText(2);
  await until(`[...document.querySelectorAll('#card-frame [dir="auto"]')].some(node =>
    node.textContent.startsWith('Inspect changes') && node.clientHeight >= parseFloat(getComputedStyle(node).lineHeight)*3)`);
  await afterLayout();
  await checkReaderActions(2);

  // A short landscape page used to clip the entire action rail below the tabs.
  await send('Emulation.setDeviceMetricsOverride',{width:568,height:320,deviceScaleFactor:1,mobile:true});
  await send('Page.navigate',{url:`http://127.0.0.1:${address.port}/?parent=1&stack=1`});
  await until('Boolean(window.fixture?.refresh)');
  await pointerClick('Open README for Books');
  await pointerClick('Share repository');
  assert.equal(await evaluate('window.fixture.opens'),1);
  assert.equal(await evaluate('window.fixture.shares'),1);
  t.diagnostic('Actual RN Web ReadmeCard, RepositoryScreen and DescriptionCard with project fonts and real rail icons; explicit summary-network/motion/native-gesture doubles. Layout, CSS text enlargement and pointer clicks are browser checks only, not native fontScale or drag/cancel proof. No external URL is opened.');
});
