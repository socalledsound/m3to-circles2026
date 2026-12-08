/**
 * Builds a binary SuperCollider SynthDef (SCgf v2 format) for SuperSonic (scsynth).
 *
 * Equivalent SuperCollider definition:
 *
 * SynthDef(\m3to_loop_player, {
 *   |buf = 0, out_bus = 0, amp = 0.45, pan = 0.0, rate = 1.0, gate = 1.0, attack = 0.28, release = 0.45|
 *   var scaledRate = BufRateScale.kr(buf) * rate;
 *   var sig = PlayBuf.ar(2, buf, scaledRate, trigger: 1.0, startPos: 0.0, loop: 1.0, doneAction: 0);
 *   var env = EnvGen.kr(Env.asr(attack, 1.0, release, \sin), gate, doneAction: 2);
 *   var level = env * amp;
 *   var out = Balance2.ar(sig[0], sig[1], pan, level);
 *   Out.ar(out_bus, out[0], out[1]);
 * })
 */

export const LOOP_SYNTHDEF_NAME = 'm3to_loop_player';

export function buildLoopPlayerSynthDef() {
  const bytes = [];

  const writeAscii = (str) => {
    for (let i = 0; i < str.length; i++) {
      bytes.push(str.charCodeAt(i) & 0xff);
    }
  };

  const writePString = (str) => {
    bytes.push(str.length & 0xff);
    writeAscii(str);
  };

  const writeInt8 = (val) => {
    bytes.push(val & 0xff);
  };

  const writeInt16BE = (val) => {
    const buf = new ArrayBuffer(2);
    new DataView(buf).setInt16(0, val, false);
    const arr = new Uint8Array(buf);
    bytes.push(arr[0], arr[1]);
  };

  const writeInt32BE = (val) => {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setInt32(0, val, false);
    const arr = new Uint8Array(buf);
    bytes.push(arr[0], arr[1], arr[2], arr[3]);
  };

  const writeFloat32BE = (val) => {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, val, false);
    const arr = new Uint8Array(buf);
    bytes.push(arr[0], arr[1], arr[2], arr[3]);
  };

  // Rate constants in scsynth: 0 = ir (scalar), 1 = kr (control), 2 = ar (audio)
  const KR = 1;
  const AR = 2;

  // Constants table
  const constants = [
    0.0,   // idx 0: zero
    1.0,   // idx 1: one
    2.0,   // idx 2: two (doneAction = Done.freeSelf, numStages = 2)
    3.0,   // idx 3: Env shape 3 (\sin S-curve)
    -99.0, // idx 4: no loopNode in EnvGen
  ];

  // Control parameters
  const params = [
    { name: 'buf', defaultValue: 0.0 },     // out 0
    { name: 'out_bus', defaultValue: 0.0 }, // out 1
    { name: 'amp', defaultValue: 0.45 },    // out 2
    { name: 'pan', defaultValue: 0.0 },     // out 3
    { name: 'rate', defaultValue: 1.0 },    // out 4
    { name: 'gate', defaultValue: 1.0 },    // out 5
    { name: 'attack', defaultValue: 0.28 }, // out 6
    { name: 'release', defaultValue: 0.45 },// out 7
  ];

  const constInput = (constIndex) => ({ ugen: -1, out: constIndex });
  const ugenInput = (ugenIndex, outIndex = 0) => ({ ugen: ugenIndex, out: outIndex });

  // UGen graph
  const ugens = [
    // 0: Control.kr (8 parameter outputs)
    {
      name: 'Control',
      rate: KR,
      specialIndex: 0,
      inputs: [],
      outputs: [KR, KR, KR, KR, KR, KR, KR, KR],
    },
    // 1: BufRateScale.kr(buf)
    {
      name: 'BufRateScale',
      rate: KR,
      specialIndex: 0,
      inputs: [ugenInput(0, 0)],
      outputs: [KR],
    },
    // 2: BinaryOpUGen '*' (scaledRate = BufRateScale.kr(buf) * rate)
    {
      name: 'BinaryOpUGen',
      rate: KR,
      specialIndex: 2, // '*'
      inputs: [ugenInput(1, 0), ugenInput(0, 4)],
      outputs: [KR],
    },
    // 3: PlayBuf.ar(2, buf, scaledRate, trigger: 1, startPos: 0, loop: 1, doneAction: 0)
    {
      name: 'PlayBuf',
      rate: AR,
      specialIndex: 0,
      inputs: [
        ugenInput(0, 0), // bufnum
        ugenInput(2, 0), // rate
        constInput(1),   // trigger = 1.0
        constInput(0),   // startPos = 0.0
        constInput(1),   // loop = 1.0 (continuous loop)
        constInput(0),   // doneAction = 0
      ],
      outputs: [AR, AR],
    },
    // 4: EnvGen.kr(Env.asr(attack, 1.0, release, \sin), gate, doneAction: 2)
    {
      name: 'EnvGen',
      rate: KR,
      specialIndex: 0,
      inputs: [
        ugenInput(0, 5), // gate
        constInput(1),   // levelScale = 1.0
        constInput(0),   // levelBias = 0.0
        constInput(1),   // timeScale = 1.0
        constInput(2),   // doneAction = 2 (Done.freeSelf on release end)
        constInput(0),   // initLevel = 0.0
        constInput(2),   // numStages = 2
        constInput(1),   // releaseNode = 1 (sustain after stage 0 while gate > 0)
        constInput(4),   // loopNode = -99
        // Stage 0: 0.0 -> 1.0 over `attack` seconds (\sin shape = 3)
        constInput(1),   // endLevel = 1.0
        ugenInput(0, 6), // time = attack
        constInput(3),   // shape = 3 (\sin)
        constInput(0),   // curve = 0.0
        // Stage 1: 1.0 -> 0.0 over `release` seconds (\sin shape = 3)
        constInput(0),   // endLevel = 0.0
        ugenInput(0, 7), // time = release
        constInput(3),   // shape = 3 (\sin)
        constInput(0),   // curve = 0.0
      ],
      outputs: [KR],
    },
    // 5: BinaryOpUGen '*' (level = env * amp)
    {
      name: 'BinaryOpUGen',
      rate: KR,
      specialIndex: 2, // '*'
      inputs: [ugenInput(4, 0), ugenInput(0, 2)],
      outputs: [KR],
    },
    // 6: Balance2.ar(left, right, pan, level)
    {
      name: 'Balance2',
      rate: AR,
      specialIndex: 0,
      inputs: [
        ugenInput(3, 0), // left
        ugenInput(3, 1), // right
        ugenInput(0, 3), // pan (-1..+1)
        ugenInput(5, 0), // level
      ],
      outputs: [AR, AR],
    },
    // 7: Out.ar(out_bus, left, right)
    {
      name: 'Out',
      rate: AR,
      specialIndex: 0,
      inputs: [
        ugenInput(0, 1), // bus = out_bus
        ugenInput(6, 0), // ch 0
        ugenInput(6, 1), // ch 1
      ],
      outputs: [],
    },
  ];

  // Header: "SCgf", version = 2 (int32), numDefs = 1 (int16)
  writeAscii('SCgf');
  writeInt32BE(2);
  writeInt16BE(1);

  // SynthDef name
  writePString(LOOP_SYNTHDEF_NAME);

  // Constants
  writeInt32BE(constants.length);
  for (const c of constants) {
    writeFloat32BE(c);
  }

  // Initial parameter values
  writeInt32BE(params.length);
  for (const p of params) {
    writeFloat32BE(p.defaultValue);
  }

  // Parameter names
  writeInt32BE(params.length);
  params.forEach((p, idx) => {
    writePString(p.name);
    writeInt32BE(idx);
  });

  // UGens
  writeInt32BE(ugens.length);
  for (const u of ugens) {
    writePString(u.name);
    writeInt8(u.rate);
    writeInt32BE(u.inputs.length);
    writeInt32BE(u.outputs.length);
    writeInt16BE(u.specialIndex);
    for (const inp of u.inputs) {
      writeInt32BE(inp.ugen);
      writeInt32BE(inp.out);
    }
    for (const outRate of u.outputs) {
      writeInt8(outRate);
    }
  }

  // Variants count (int16) = 0
  writeInt16BE(0);

  return new Uint8Array(bytes);
}
