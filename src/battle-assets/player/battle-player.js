import {AnimConfig,bindScene} from './original-player.js';
import {Clock,TonePipeline,OriginalMove} from './player-core.js';
import {EntryAnimation} from './entry-player.js';
import {entryCry} from './entry-cries.js';
import {WeatherHitAnimation} from './weather-hit-player.js';
import {MegaAnimation} from './mega-player.js';
import {renderTimedSurface,adaptTimedBackgrounds} from './timed-backgrounds.js';
const backgroundOnly=new URLSearchParams(location.search).get('layer')==='background';
const post=m=>window.webkit?.messageHandlers.rogue.postMessage({...m,layer:backgroundOnly?'background':'foreground'});
window.addEventListener('unhandledrejection',e=>post({kind:'error',message:String(e.reason?.stack||e.reason)}));
let scene,manifest,field,actors=[],runs=[],done=true,generation=0,rawDefinitions=new Map(),pending=false;
let entryAnimations=[],weatherHit=null,mega=null;
let spritePlaybackRate=1;
const assets=new Map();
const resourceOrder=[],soundOrder=[];
let effectsVolume=0;
const soundEvents=[];
window.ptbSetEffectsVolume=value=>{effectsVolume=Number.isFinite(value)?Math.max(0,Math.min(1,value)):0.35;if(scene)scene.sound.setVolume(backgroundOnly?0:effectsVolume);return effectsVolume;};
async function json(path){if(rawDefinitions.size>=24&&!rawDefinitions.has(path))rawDefinitions.delete(rawDefinitions.keys().next().value);if(!rawDefinitions.has(path))rawDefinitions.set(path,fetch(path).then(r=>{if(!r.ok)throw Error('Missing original timeline '+path);return r.json();}));return rawDefinitions.get(path);}
function loadAssets(entry,soundOnly=false){return new Promise((resolve,reject)=>{
 const graphics=new Set(entry.graphics),names=soundOnly?[]:[...entry.graphics,...entry.backgrounds];let needed=0;
 for(const name of names){if(scene.textures.exists(name))continue;needed++;const url='images/battle_anims/'+encodeURIComponent(name)+'.png';if(graphics.has(name))scene.load.spritesheet(name,url,{frameWidth:96,frameHeight:96});else scene.load.image(name,url);}
 for(const name of entry.sounds){const key='battle_anims/'+name;if(scene.cache.audio.exists(key))continue;needed++;scene.load.audio(key,'audio/battle_anims/'+encodeURIComponent(name));}
 if(!needed){resolve();return;}
 const fail=file=>{scene.load.off('complete',finish);reject(Error('Missing original asset '+file.key));};
 const finish=()=>{scene.load.off('loaderror',fail);
 for(const name of names){const i=resourceOrder.indexOf(name);if(i>=0)resourceOrder.splice(i,1);resourceOrder.push(name);}
 while(resourceOrder.length>24){const old=resourceOrder.shift();if(!names.includes(old))scene.textures.remove(old);}
 for(const name of entry.sounds){const key='battle_anims/'+name;const i=soundOrder.indexOf(key);if(i>=0)soundOrder.splice(i,1);soundOrder.push(key);}
 while(soundOrder.length>48){const old=soundOrder.shift();scene.sound.removeByKey(old);scene.cache.audio.remove(old);}
 resolve();};scene.load.once('complete',finish);scene.load.once('loaderror',fail);scene.load.start();
 });}
async function loadEntryAssets(payload){
 const sources=new Set(payload.entrySources??[payload.source]);
 for(const actor of payload.actors)if(sources.has(actor.key))actor.cry=entryCry(actor.speciesID,actor.form,actor.hpRatio,manifest.cries);
 const cries=[...new Map(payload.actors.filter(a=>a.cry).map(a=>[a.cry.key,a.cry])).values()];
 const loadAtlas=async(key,path)=>{
  if(scene.textures.exists(key))return;
  const data=await json(path);
  const images=await Promise.all(data.textures.map(t=>new Promise((resolve,reject)=>{
   const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(Error('Missing original ball atlas '+t.image));
   image.src=new URL(t.image,new URL(path,location.href)).href;
  })));
  scene.textures.addAtlasJSONArray(key,images,data.textures);
 };
 await Promise.all([loadAtlas('entry-pb',manifest.entryAssets.ball),loadAtlas('entry-particles',manifest.entryAssets.particles),loadAtlas('entry-shiny',manifest.entryAssets.shiny),
  ...[['entry-throw',manifest.entryAssets.throw],['entry-release',manifest.entryAssets.release],['entry-sparkle',manifest.entryAssets.sparkle],...cries.map(c=>[c.key,c.path])].map(async([key,path])=>{
   if(scene.cache.audio.exists(key))return;
   const response=await fetch(path);if(!response.ok)throw Error('Missing original entry sound '+path);
   const buffer=await scene.sound.context.decodeAudioData(await response.arrayBuffer());scene.cache.audio.add(key,buffer);
  })]);
 for(const cry of cries){const i=soundOrder.indexOf(cry.key);if(i>=0)soundOrder.splice(i,1);soundOrder.push(cry.key);}
 while(soundOrder.length>48){const old=soundOrder.shift();scene.sound.removeByKey(old);scene.cache.audio.remove(old);}
 for(const actor of payload.actors)if(actor.cry)actor.cry.duration=scene.cache.audio.get(actor.cry.key).duration;
}
async function atlas(key,payload){
 if(scene.textures.exists(key))return;
 const images=await Promise.all(payload.frames.map(src=>new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(Error('Invalid native GIF frame'));image.src=src;})));
 const width=images[0].width,height=images[0].height;
 const columns=Math.min(16,images.length),rows=Math.ceil(images.length/columns),t=scene.textures.createCanvas(key,width*columns,height*rows);t.context.imageSmoothingEnabled=false;
 images.forEach((image,i)=>{t.context.drawImage(image,(i%columns)*width,Math.floor(i/columns)*height,width,height);t.add('gif-'+i,0,(i%columns)*width,Math.floor(i/columns)*height,width,height);});t.refresh();
 let cycleLength=0;
 const frameEnds=payload.delays.map(delay=>cycleLength+=delay*1000);
 assets.set(key,{frameEnds,cycleLength});
}
// Keep source timing/depth operations intact; render separate native surfaces around the HUD.
function layer(object,kind,viewport){
 object.setData('battleLayer',kind);
 const render=object.renderWebGL;
 object.renderWebGL=function(...args){
  if(backgroundOnly!==(kind==='background'))return;
  return viewport ? renderTimedSurface(this,render,args,viewport):render.apply(this,args);
 };
 return object;
}
function orderLayers(){const rank={background:0,actor:1,effect:2};field.list.sort((a,b)=>(rank[a.getData('battleLayer')]??1)-(rank[b.getData('battleLayer')]??1));}
function makeActor(data,scale){
 const p=layer(scene.add.container(data.x/scale,data.y/scale),'actor');field.add(p);p.cryInfo=data.cry;p.own=data.own;p.slot=data.slot;p.key=data.key;p.visible=data.visible!==false;p.shiny=data.shiny===true;p.variant=0;p.gif=-1;
 const base=scene.add.sprite(0,0,data.texture,'gif-0').setOrigin(.5,1).setPipeline('NativeTone');p.add(base);p.base=base;p.textureKey=data.texture;
 base.pipelineData.tone=[0,0,0,0];base.pipelineData.spriteColors=[];base.pipelineData.fusionSpriteColors=[];
 p.getSprite=()=>base;p.isOnField=()=>true;p.getTag=()=>null;p.isPlayer=()=>data.own;p.getBattleSpriteKey=()=>data.texture;p.cry=()=>null;p.getSpriteScale=()=>1;p.getSubstituteOffset=()=>[0,0];return p;
}
function advanceSprites(spriteTime){
 for(const actor of actors){
  const {frameEnds,cycleLength}=assets.get(actor.textureKey);
  const phase=(spriteTime*spritePlaybackRate)%cycleLength;
  const frame=Math.max(0,frameEnds.findIndex(end=>phase<end));
  if(frame===actor.gif)continue;
  actor.gif=frame;
  const textureFrame='gif-'+frame;
  actor.base.setFrame(textureFrame);
  actor.base.emit('animationupdate',null,{textureFrame});
 }
}
function timedLayer(resource){return /\bFG\b/i.test(resource)||resource==='PRAS- Sketch + Lick'?'effect':'background';}
function facade(index,user,sharedCaster=true,viewport){
 const add={tileSprite:(...args)=>layer(scene.add.tileSprite(...args),timedLayer(args[4]),viewport),rectangle:(...args)=>layer(scene.add.rectangle(...args),'background',viewport)};
 const audioEnabled=!backgroundOnly&&index===0;
 const sound={get:key=>scene.sound.get(key),play:(key,config)=>{
  if(audioEnabled){soundEvents.push({key,volume:config.volume*scene.sound.volume,pitch:config.rate,clock:owner.clock.now});if(soundEvents.length>48)soundEvents.shift();}
  return scene.sound.play(key,config);
 }};
 const owner={field,audioEnabled,sound,add,done:false};owner.clock=new Clock(owner);owner.tweens=owner.clock;
 // One authored background and caster representation for a spread move; each target still gets its own original target/graphic track.
 if(index>0)owner.add={tileSprite:(...args)=>add.tileSprite(...args).setVisible(false),rectangle:(...args)=>add.rectangle(...args).setVisible(false)};
 owner.addFieldSprite=(x,y,key,frame)=>layer(scene.add.sprite(x,y,key,frame),'effect');
 owner.addPokemonSprite=(p,x,y,texture,frame)=>{const sprite=layer(scene.add.sprite(x,y,texture,frame).setPipeline('NativeTone'),'actor').setData('actorKey',p.key);if(index>0&&sharedCaster&&p===user){const set=sprite.setVisible;sprite.setVisible=function(){return set.call(this,false);};}return sprite;};
 owner.getEnemyPokemon=()=>actors.find(a=>!a.own);owner.getPlayerPokemon=()=>actors.find(a=>a.own);
 owner.getEnemyField=()=>actors.filter(a=>!a.own);owner.getPlayerField=()=>actors.filter(a=>a.own);return owner;
}
function scheduleMoveSounds(owner,config){
 const playbackRate=scene.sound.rate;
 let finishAfter=performance.now()+1400/playbackRate;
 if(owner.audioEnabled){
  for(const [frame,events] of config.frameTimedEvents){
   for(const event of events){
    if(event.getEventType()!=='AnimTimedSoundEvent'||!event.resourceName)continue;
    // Each original animation frame fires after one 50 ms clock step.
    owner.clock.addCounter({duration:(frame+1)*50,onComplete:()=>{
     event.execute();
     const duration=scene.cache.audio.get('battle_anims/'+event.resourceName).duration;
     finishAfter=Math.max(finishAfter,performance.now()+duration*1000/(event.pitch*0.01*playbackRate));
    }});
   }
  }
 }
 return ()=>owner.clock.counters.length===0&&performance.now()>=finishAfter;
}
function clear(){mega=null;weatherHit=null;entryAnimations=[];generation++;soundEvents.length=0;scene.sound.stopAll();scene.sound.removeAll();for(const r of runs)r.clock.reset();runs=[];actors=[];field.removeAll(true);done=true;scene.game.step(performance.now(),0);scene.game.loop.sleep();}
window.ptbPrepare=async function(payload){
 if(pending)throw Error('Original player is already preparing');pending=true;
 try{
 clear();window.ptbSetEffectsVolume(payload.effectsVolume??effectsVolume);
 spritePlaybackRate=payload.presentationSpeed??1;
 scene.sound.setRate(spritePlaybackRate);
 window.ptbEntryStage="audio";if(!backgroundOnly&&effectsVolume>0){scene.sound.unlock();await scene.sound.context?.resume();}
 const run=generation,entry=manifest.entries[payload.move]??manifest.fieldEntries?.[payload.move]??manifest.statusEntries?.[payload.move];
 let definition;
 if(payload.mega){
  const paths=Object.entries(manifest.megaAssets.sounds).map(([name,path])=>['mega-'+name,path]);
  const actor=payload.actors.find(a=>a.key===payload.source);
  actor.cry=entryCry(actor.speciesID,actor.form,actor.hpRatio,manifest.cries);
  if(actor.cry)paths.push([actor.cry.key,actor.cry.path]);
  await Promise.all(paths.map(async([key,path])=>{if(!scene.cache.audio.exists(key)){
   const response=await fetch(path);if(!response.ok)throw Error('Missing Mega sound '+path);
   scene.cache.audio.add(key,await scene.sound.context.decodeAudioData(await response.arrayBuffer()));
  }}));
  if(actor.cry)actor.cry.duration=scene.cache.audio.get(actor.cry.key).duration;
  for(const [key] of paths){const i=soundOrder.indexOf(key);if(i>=0)soundOrder.splice(i,1);soundOrder.push(key);}
  while(soundOrder.length>48){const old=soundOrder.shift();scene.sound.removeByKey(old);scene.cache.audio.remove(old);}
  if(!scene.textures.exists('mega-particle')){
   const image=new Image();image.src=manifest.megaAssets.particle;await image.decode();scene.textures.addImage('mega-particle',image);
  }
 }
 else if(payload.weatherHit){
  if(!scene.cache.audio.exists('weather-hit')){
   const response=await fetch(manifest.weatherHitAssets.sound);if(!response.ok)throw Error('Missing weather hit sound');
   scene.cache.audio.add('weather-hit',await scene.sound.context.decodeAudioData(await response.arrayBuffer()));
  }
 }
 else if(payload.transition){window.ptbEntryStage="assets";await loadEntryAssets(payload);window.ptbEntryStage="loaded";}
 else {if(!entry)throw Error('Unsupported original move '+payload.move);definition=await json(entry.file);await loadAssets(entry,payload.reducedMotion);}
 payload.actors=[...payload.actors,...(payload.previousActors??(payload.previous?[payload.previous]:[]))];
 const current=new Set(payload.actors.map(a=>a.texture));
 for(const actor of payload.actors){window.ptbEntryStage="atlas";await atlas(actor.texture,actor.sprite);const data=assets.get(actor.texture);assets.delete(actor.texture);assets.set(actor.texture,data);}
 for(const key of [...assets.keys()])if(assets.size>16&&!current.has(key)){assets.delete(key);scene.textures.remove(key);}
 if(run!==generation)throw Error('Original playback canceled');
 scene.scale.resize(payload.width,payload.height);const scale=payload.scale;field.setScale(scale);
 actors=payload.actors.map(a=>makeActor(a,scale));advanceSprites(Date.now());
 const user=actors.find(a=>a.key===payload.source);if(!user)throw Error('Missing original move actor');
 if(payload.mega){
  const addParticle=()=>{const p=layer(scene.add.image(0,0,'mega-particle'),'effect');field.add(p);return p;};
  const addBackdrop=color=>{const p=layer(scene.add.rectangle(payload.width/scale/2,payload.height/scale/2,payload.width/scale,payload.height/scale,color,1).setAlpha(0),'background');field.add(p);return p;};
  mega=new MegaAnimation({incoming:user,outgoing:actors.find(a=>a.key==='mega-outgoing-'+payload.source),addParticle,addBackdrop,reducedMotion:payload.reducedMotion,
   audioTail:Math.max(...Object.entries({charge:250,beam:3350,sparkle:4850,shine:5750}).filter(([name])=>!payload.reducedMotion||name==='shine').map(([name,at])=>at/2+scene.cache.audio.get('mega-'+name).duration*1000)),
   playSound:(key,clock,config={})=>{if(!backgroundOnly){soundEvents.push({key,clock,volume:effectsVolume,pitch:config.rate??1});scene.sound.play(key,{volume:1,...config});}}});
  done=false;scene.game.loop.sleep();return {frames:Math.ceil(mega.duration/50),audioTail:Math.max(scene.cache.audio.get('mega-shine').duration,user.cryInfo?.duration??0)};
 }

 if(payload.weatherHit){
  weatherHit=new WeatherHitAnimation({actor:user,playSound:()=>{if(!backgroundOnly){soundEvents.push({key:'weather-hit',volume:effectsVolume,pitch:1,clock:0});scene.sound.play('weather-hit',{volume:1});}}});
  done=false;scene.game.loop.sleep();return {frames:10};
 }
 if(payload.transition){
  const add=(key,frame)=>{const sprite=layer(scene.add.sprite(0,0,key,frame),'effect');field.add(sprite);return sprite;};
  const entrySounds=new Set();
  entryAnimations=(payload.entrySources??[payload.source]).map((key,index)=>new EntryAnimation({scene,field,
   incoming:actors.find(a=>a.key===key),outgoing:actors.find(a=>a.key==='entry-outgoing-'+key)??(index===0?actors.find(a=>a.key==='entry-outgoing'):undefined),add,
   playSound:(key,clock,config={})=>{const token=key+':'+clock;if(!backgroundOnly&&!entrySounds.has(token)){entrySounds.add(token);soundEvents.push({key,volume:scene.sound.volume,pitch:config.rate??1,clock});scene.sound.play(key,{volume:1,...config});}}}));
  done=false;scene.game.loop.sleep();return {frames:Math.ceil(Math.max(...entryAnimations.map(a=>a.duration))/50),audioTail:Math.max(0,...actors.map(a=>a.cryInfo?a.cryInfo.duration/a.cryInfo.rate:0))};
 }
 const targets=payload.targets.map(t=>actors.find(a=>a.key===t.key)).filter(Boolean);if(!targets.length)targets.push(user);
 const variants=Array.isArray(definition)?definition:[definition];
 // A global condition's USER-focused particles apply to every active battler. Side conditions stay local.
 const localField=payload.globalField&&variants.some(v=>v.frames.some(fs=>fs.some(f=>f.target===2&&f.focus===2)));
 const pairs=localField?actors.map(a=>({user:a,target:a})):targets.map(target=>({user,target}));
 if(payload.reducedMotion){
  const soundUser=pairs[0].user;
  const variant=!soundUser.own&&variants.length>1?variants[1]:variants[0];
  const owner=facade(0,soundUser);
  owner.soundsFinished=scheduleMoveSounds(owner,new AnimConfig({...variant,frames:[]}));
  runs.push(owner);
  done=false;scene.game.loop.sleep();return {frames:variant.frames.length};
 }
 for(const [index,pair]of pairs.entries()){
  const {user,target}=pair,opposing=!user.own&&variants.length>1;
  const owner=facade(index,user,!localField,{width:payload.width,height:payload.height}),config=new AnimConfig(variants[opposing?1:0]);
  adaptTimedBackgrounds(config,owner);
  if(!payload.hit)config.frames=config.frames.map(fs=>fs.filter(f=>f.target===0||(f.target===2&&(f.focus===2||f.focus===4))));
  owner.unhitTarget=!payload.hit&&target!==user?target:null;
  bindScene(owner);owner.animation=new OriginalMove(config,user,target,opposing,{width:payload.width/scale,height:payload.height/scale});runs.push(owner);owner.animation.play(false,()=>{owner.done=true;});
 }
 done=false;scene.game.loop.sleep();return {frames:runs[0].animation.config.frames.length};
 }finally{pending=false;}
};
window.ptbAdvance=function(delta,spriteTime=Date.now()){
 advanceSprites(spriteTime);
 if(mega){done=mega.advance(delta);}
 else if(weatherHit){done=weatherHit.advance(delta);}
 else if(entryAnimations.length){const completed=entryAnimations.map(animation=>animation.advance(delta));done=completed.every(Boolean);}
 else {
  for(const owner of runs){
   if(owner.done)continue;
   bindScene(owner);owner.clock.advance(delta);
   if(owner.unhitTarget)owner.unhitTarget.getSprite().setVisible(true);
   if(owner.soundsFinished)owner.done=owner.soundsFinished();
  }
  done=runs.every(owner=>owner.done);
 }
 orderLayers();scene.game.isPaused=false;scene.game.step(performance.now(),0);scene.game.loop.sleep();
 return {done,clock:entryAnimations[0]?.elapsed??runs[0]?.clock.now??0,entry:entryAnimations[0]?.inspect()??null,entries:entryAnimations.map(animation=>animation.inspect())};
};
window.ptbFinish=function(){clear();return true;};
window.ptbInspect=()=>({done,mega:mega?.inspect()??null,weatherHit:weatherHit?.inspect()??null,effectsVolume:scene.sound.volume,effectsRate:scene.sound.rate,audioState:scene.sound.context?.state,soundEvents:[...soundEvents],playingSounds:scene.sound.sounds.filter(s=>s.isPlaying).length,soundInstances:scene.sound.sounds.length,layer:backgroundOnly?'background':'foreground',layers:field.list.map(a=>a.getData('battleLayer')),actors:actors.map(a=>({key:a.key,visible:a.visible,spriteVisible:a.base.visible,shiny:a.shiny,gif:a.gif,x:a.x,y:a.y,width:a.base.width,height:a.base.height,pixelScale:field.scaleX})),tracks:runs.length,sprites:field.list.filter(a=>a.texture).map(a=>({texture:a.texture.key,actor:a.getData('actorKey'),frame:a.frame?.name,tone:a.pipelineData?.tone??[0,0,0,0],x:a.x,y:a.y,screenX:a.getWorldTransformMatrix().tx,screenY:a.getWorldTransformMatrix().ty,visible:a.visible})),graphics:field.list.filter(a=>a.texture?.key?.startsWith('PRAS-')).length,clock:entryAnimations[0]?.elapsed??runs[0]?.clock.now??0,entry:entryAnimations[0]?.inspect()??null,entries:entryAnimations.map(a=>a.inspect()),backdrops:field.list.filter(a=>a.type==='TileSprite').map(a=>({resource:a.displayTexture?.key,layer:a.getData('battleLayer'),visible:a.visible,alpha:a.alpha}))});
fetch('manifest.json').then(r=>r.json()).then(m=>{
 manifest=m;
 new Phaser.Game({type:Phaser.WEBGL,parent:'stage',width:800,height:320,transparent:true,pixelArt:true,render:{antialias:false,roundPixels:false,preserveDrawingBuffer:true},scene:{
 create(){scene=this;this.game.renderer.pipelines.add('NativeTone',new TonePipeline(this.game));field=this.add.container(0,0);post({kind:'ready'});setTimeout(()=>this.game.loop.sleep(),0);},update(){}
 }});
}).catch(e=>post({kind:'error',message:String(e)}));
