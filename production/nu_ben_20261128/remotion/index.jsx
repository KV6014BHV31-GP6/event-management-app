import React from 'react';
import {AbsoluteFill, Audio, cancelRender, Composition, continueRender, delayRender, Freeze, Img, OffthreadVideo, Sequence, registerRoot,
  staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import edit from '../edit.json';

let loadingFont;
function FilmFont() {
  const [handle] = React.useState(() => delayRender('Local Inter font'));
  React.useEffect(() => {
    if (!loadingFont) {
      const face = new FontFace('Film Inter', 'url('+JSON.stringify(staticFile('Inter.woff2'))+')',
        {weight:'100 900'});
      loadingFont = face.load().then(loaded => document.fonts.add(loaded));
    }
    loadingFont.then(() => continueRender(handle), cancelRender);
  }, [handle]);
  return null;
}

function Subtitle({cues}) {
  const ms = useCurrentFrame() * 1000 / useVideoConfig().fps;
  const cue = cues.find(c => c.startMs <= ms && ms < c.endMs);
  if (!cue) return null;
  return <div style={{position:'absolute', left:84, right:84, bottom:28, textAlign:'center',
    fontFamily:'Film Inter', fontSize:43, lineHeight:1.17,
    fontWeight:600, color:'#fff', whiteSpace:'pre-line'}}>
    <span style={{display:'inline-block', padding:'6px 18px 9px', borderRadius:8,
      backgroundColor:'rgba(18,24,24,.94)'}}>{cue.text}</span>
  </div>;
}

function MovingPicture({shot, src, style}) {
  const frame = useCurrentFrame();
  const video = <OffthreadVideo src={src} muted trimBefore={shot.inFrame} style={style}/>;
  return frame < shot.playFrames ? video : <Freeze frame={shot.playFrames-1}>{video}</Freeze>;
}

function Picture({shot}) {
  const style = {width:'100%', height:'100%', objectFit:'contain', display:'block'};
  const src = staticFile(shot.src);
  const label = shot.id === 'opening' ? 'Benjamin · Registration and review' :
    shot.id === 'technicalRetest' ? 'Technical retest · Mobile viewport (desktop Chromium)' :
    shot.caseLabel?.split('  ·  ')[0];
  // Keep the burned captions clear of both the hand release and the source controls.
  return <><div style={{position:'absolute', inset:label?'42px 0 142px':'0 0 142px'}}>
    {shot.kind==='still' ? <Img src={src} style={style}/> :
      <MovingPicture shot={shot} src={src} style={style}/>}
  </div>{label && <div style={{position:'absolute',left:56,top:5,fontFamily:'Film Inter',
    fontSize:26,fontWeight:600,color:'white'}}>{label}</div>}</>;
}

function Film({cut, shots, takes, foley, captions}) {
  const {durationInFrames} = useVideoConfig();
  if (!shots || shots.at(-1)?.end !== durationInFrames || !takes?.length || !captions?.length)
    throw new Error('Missing conformed media. Run conform.py for '+cut);
  return <AbsoluteFill style={{backgroundColor:'#182120'}}>
    <FilmFont/>
    {shots.map(s => <Sequence key={s.id} name={s.id} from={s.start} durationInFrames={s.end-s.start}>
      <Picture shot={s}/>
    </Sequence>)}
    {takes.map(t => <Sequence key={t.src+'-'+t.start} name="English narration"
      from={t.start} durationInFrames={t.frames}><Audio src={staticFile(t.src)}/></Sequence>)}
    {foley.map(s => <Sequence key={s.start} name={s.id} from={s.start} durationInFrames={s.frames}>
      <Audio src={staticFile(s.src)} volume={s.volume}/>
    </Sequence>)}
    <Subtitle cues={captions}/>
  </AbsoluteFill>;
}

function Root() {
  return <>{Object.entries({pilot:'BenPilot14',master:'BenRegistration75'}).map(([cut,id]) =>
    <Composition key={id} id={id} component={Film} width={edit.width} height={edit.height}
      fps={edit.fps} durationInFrames={edit.shots[cut].at(-1)[1]} defaultProps={{cut}}/>)}</>;
}
registerRoot(Root);
