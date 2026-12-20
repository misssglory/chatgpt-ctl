"""Generate original, quiet, click-free PCM notification sounds (no dependencies)."""
import math, struct, wave
from pathlib import Path
RATE = 24000
DEST = Path(__file__).resolve().parents[1] / 'sounds'
DEST.mkdir(exist_ok=True)
# (duration, [(onset, frequency, duration, amplitude), ...])
SOUNDS = {
 'answer_complete': (.45, [(0,523.25,.25,.19),(.13,783.99,.32,.18)]),
 'answer_hook_transition': (.35, [(0,293.66,.15,.23),(.17,440,.18,.20)]),
 'hook_complete': (.65, [(0,523.25,.29,.19),(.13,659.25,.31,.17),(.27,1046.5,.38,.16)]),
 'hook_failed': (.55, [(0,440,.26,.23),(.18,311.13,.37,.22)]),
 'code_complete': (.20, [(0,880,.20,.20)]),
 'code_failed': (.35, [(0,220,.13,.25),(.17,220,.18,.22)]),
}
for name,(duration,notes) in SOUNDS.items():
    frames=[]
    for i in range(round(RATE*duration)):
        t=i/RATE; value=0
        for start,freq,length,amp in notes:
            x=t-start
            if 0 <= x < length:
                envelope=min(1,x/.012,(length-x)/.045)*math.exp(-2.2*x/length)
                value+=amp*envelope*(math.sin(2*math.pi*freq*x)+.12*math.sin(4*math.pi*freq*x))
        frames.append(struct.pack('<h',round(32767*max(-1,min(1,value)))))
    with wave.open(str(DEST/(name+'.wav')),'wb') as out:
        out.setparams((1,2,RATE,0,'NONE','not compressed'));out.writeframes(b''.join(frames))
