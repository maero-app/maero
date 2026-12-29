// 마에로 음성 대화 오디오 헬퍼. 입력(마이크 또는 파일 주입)과 합성한 WAV 재생을 한 AVAudioEngine에서 처리한다.
// 같은 엔진에서 재생하므로 마이크 모드의 voice processing I/O(에코 제거)가 재생 소리를 기준 신호로 쓴다. 말을 합성하지는 않는다.
//
// 실행:
//   rvaudio --mic [--no-aec] [--mute | --volume 0~1]
//   rvaudio --file [--mute]        입력은 무음을 실시간으로 흘리고, inject 명령으로 WAV를 섞는다
//
// stdout(JSON 한 줄씩, ts는 epoch ms):
//   {"t":"ready","rate":16000}
//   {"t":"pcm","ts":..,"d":"<base64 Int16LE 512샘플>"}   (32ms마다)
//   {"t":"inject_start","id":..,"ts":..} {"t":"speech_end","id":..,"ts":..} {"t":"inject_end","id":..,"ts":..}
//   {"t":"tts_start","id":..,"ts":..,"lat":출력지연ms} {"t":"tts_done","id":..,"ts":..} {"t":"tts_stopped","ts":..}
// stdin(JSON 한 줄씩):
//   {"cmd":"play","id":"..","path":"<wav>","rm":true} {"cmd":"skip","id":".."} {"cmd":"stop"} {"cmd":"volume","v":0~1} {"cmd":"inject","id":"..","path":"..","endMs":말끝(선택)} {"cmd":"quit"}
// play는 받은 순서대로 재생하고 rm이면 읽은 뒤 지운다. skip은 소리 없이 tts_done만 낸다.

import AVFoundation
import Foundation

// ── 책임 프로세스 위임 해제로 다시 띄우기 (native/dictation과 같은 방식) ──
// 앱(Electron)의 자식으로 뜨면 TCC가 마이크·음성 인식 권한을 앱에 묻는다. 자기 자신을 disclaim으로 다시 띄워
// 이 헬퍼 번들(마에로 음성 대화, Info.plist의 사용 설명)이 직접 권한을 받게 한다. --no-disclaim이면 건너뛴다.
typealias DisclaimFn = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32
var signalSources: [DispatchSourceSignal] = []
func respawnDisclaimed() -> Never {
  let argv = CommandLine.arguments
  let path = Bundle.main.executablePath ?? argv[0]
  var attr: posix_spawnattr_t? = nil
  posix_spawnattr_init(&attr)
  if let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_spawnattrs_setdisclaim") {
    _ = unsafeBitCast(sym, to: DisclaimFn.self)(&attr, 1)
  }
  var env = ProcessInfo.processInfo.environment
  env["MAERO_VOICE_CHILD"] = "1"
  var cArgs: [UnsafeMutablePointer<CChar>?] = argv.map { strdup($0) } + [nil]
  var cEnv: [UnsafeMutablePointer<CChar>?] = env.map { strdup("\($0.key)=\($0.value)") } + [nil]
  var pid: pid_t = 0
  let rc = posix_spawn(&pid, path, nil, &attr, &cArgs, &cEnv)
  posix_spawnattr_destroy(&attr)
  if rc != 0 { FileHandle.standardError.write("posix_spawn 실패 \(rc)\n".data(using: .utf8)!); exit(2) }
  let child = pid
  for sig in [SIGTERM, SIGINT, SIGHUP] {
    signal(sig, SIG_IGN)
    let src = DispatchSource.makeSignalSource(signal: sig, queue: .main)
    src.setEventHandler { kill(child, sig) }
    src.resume()
    signalSources.append(src)
  }
  DispatchQueue.global().async {
    var status: Int32 = 0
    while waitpid(child, &status, 0) == -1 && errno == EINTR {}
    exit((status & 0x7f) == 0 ? (status >> 8) & 0xff : 128 + (status & 0x7f))
  }
  dispatchMain()
}
if ProcessInfo.processInfo.environment["MAERO_VOICE_CHILD"] == nil && !CommandLine.arguments.contains("--no-disclaim") {
  respawnDisclaimed()
}


setvbuf(stdout, nil, _IOLBF, 0)
let outLock = NSLock()
func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj), let line = String(data: data, encoding: .utf8) else { return }
  let bytes = Array((line + "\n").utf8)
  outLock.lock()
  var off = 0
  while off < bytes.count {
    let total = bytes.count
    let n = bytes.withUnsafeBytes { write(1, $0.baseAddress! + off, total - off) }
    if n <= 0 { break }
    off += n
  }
  outLock.unlock()
}
func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }
func fail(_ msg: String) -> Never { emit(["t": "error", "message": msg]); exit(2) }

let args = CommandLine.arguments
func arg(_ name: String) -> String? {
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}

let micMode = args.contains("--mic")
let debugCh = args.contains("--debug-ch")
let useAEC = !args.contains("--no-aec")

// ── 엔진 ────────────────────────────────────────────────────
let engine = AVAudioEngine()
let player = AVAudioPlayerNode()
engine.attach(player)
let rate: Double = 16000
let frameLen = 512
let outFormat16 = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false)!

// 재생 포맷. 받은 WAV는 샘플레이트가 달라도 여기에 맞춰 바꾼다 (Supertonic 3은 44.1kHz)
let ttsFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 44100, channels: 1, interleaved: false)!

// ── 입력: 16kHz 프레임으로 내보내기 ──────────────────────────
var pending: [Float] = []
let pendLock = NSLock()
func emitFrame(_ f: ArraySlice<Float>, ts: Double) {
  var d = Data(capacity: f.count * 2)
  for s in f {
    var v = Int16(max(-1, min(1, s)) * 32767).littleEndian
    withUnsafeBytes(of: &v) { d.append(contentsOf: $0) }
  }
  emit(["t": "pcm", "ts": ts, "d": d.base64EncodedString()])
}

func loadWav16k(_ path: String) -> [Float]? {
  guard let f = try? AVAudioFile(forReading: URL(fileURLWithPath: path)) else { return nil }
  let inFmt = f.processingFormat
  guard let inBuf = AVAudioPCMBuffer(pcmFormat: inFmt, frameCapacity: AVAudioFrameCount(f.length)), (try? f.read(into: inBuf)) != nil,
    let conv = AVAudioConverter(from: inFmt, to: outFormat16) else { return nil }
  let cap = AVAudioFrameCount(Double(inBuf.frameLength) * rate / inFmt.sampleRate + 1024)
  guard let out = AVAudioPCMBuffer(pcmFormat: outFormat16, frameCapacity: cap) else { return nil }
  var given = false
  var err: NSError?
  conv.convert(to: out, error: &err) { _, status in
    if given { status.pointee = .endOfStream; return nil }
    given = true; status.pointee = .haveData; return inBuf
  }
  return Array(UnsafeBufferPointer(start: out.floatChannelData![0], count: Int(out.frameLength)))
}

/// 마지막으로 소리가 있는 샘플 위치(10ms 창 RMS가 최대치-35dB 및 -50dBFS 이상)
func speechEndIndex(_ s: [Float]) -> Int {
  let win = 160
  var rms: [Float] = []
  var i = 0
  while i + win <= s.count {
    var acc: Float = 0
    for k in i..<(i + win) { acc += s[k] * s[k] }
    rms.append(sqrt(acc / Float(win))); i += win
  }
  guard let peak = rms.max(), peak > 0 else { return s.count }
  let th = max(peak * 0.0178, 0.00316)  // -35dB, -50dBFS
  guard let last = rms.lastIndex(where: { $0 >= th }) else { return s.count }
  return min(s.count, (last + 1) * win)
}

struct Injection { let id: String; let samples: [Float]; let endIdx: Int; var pos = 0; var started = false; var endSent = false }
var injections: [Injection] = []

func startFileInput() {
  Thread.detachNewThread {
    let period = Double(frameLen) / rate
    let t0 = Date().timeIntervalSince1970
    var n = 0
    while true {
      let ts = (t0 + Double(n) * period) * 1000
      var frame = [Float](repeating: 0, count: frameLen)
      pendLock.lock()
      if !injections.isEmpty {
        var inj = injections[0]
        if !inj.started { inj.started = true; emit(["t": "inject_start", "id": inj.id, "ts": ts]) }
        let take = min(frameLen, inj.samples.count - inj.pos)
        for k in 0..<take { frame[k] = inj.samples[inj.pos + k] }
        if !inj.endSent && inj.pos + take >= inj.endIdx {
          inj.endSent = true
          emit(["t": "speech_end", "id": inj.id, "ts": ts + Double(inj.endIdx - inj.pos) / rate * 1000])
        }
        inj.pos += take
        if inj.pos >= inj.samples.count {
          emit(["t": "inject_end", "id": inj.id, "ts": ts + Double(take) / rate * 1000])
          injections.removeFirst()
        } else { injections[0] = inj }
      }
      pendLock.unlock()
      emitFrame(frame[...], ts: ts)
      n += 1
      let next = t0 + Double(n) * period
      let wait = next - Date().timeIntervalSince1970
      if wait > 0 { Thread.sleep(forTimeInterval: wait) }
    }
  }
}

func startMicInput() {
  let input = engine.inputNode
  let fmt = input.outputFormat(forBus: 0)
  if fmt.sampleRate == 0 { fail("사용할 수 있는 마이크 입력이 없습니다") }
  let monoIn = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: fmt.sampleRate, channels: 1, interleaved: false)!
  guard let conv = AVAudioConverter(from: monoIn, to: outFormat16) else { fail("변환기 생성 실패") }
  input.installTap(onBus: 0, bufferSize: 1024, format: nil) { buf, _ in
    let ts = nowMs()
    if debugCh, let d = buf.floatChannelData {
      var r: [Double] = []
      for c in 0..<Int(buf.format.channelCount) { var a: Float = 0; for k in 0..<Int(buf.frameLength) { a += d[c][k] * d[c][k] }; r.append(Double(10 * log10(a / Float(buf.frameLength) + 1e-12))) }
      emit(["t": "chdb", "db": r.map { Int($0) }])
    }
    // 첫 채널만 쓴다(voice processing은 여러 채널을 줄 수 있다)
    guard let mono = AVAudioPCMBuffer(pcmFormat: monoIn, frameCapacity: buf.frameLength) else { return }
    mono.frameLength = buf.frameLength
    memcpy(mono.floatChannelData![0], buf.floatChannelData![0], Int(buf.frameLength) * 4)
    let cap = AVAudioFrameCount(Double(buf.frameLength) * rate / fmt.sampleRate + 64)
    guard let out = AVAudioPCMBuffer(pcmFormat: outFormat16, frameCapacity: cap) else { return }
    var given = false
    var err: NSError?
    conv.convert(to: out, error: &err) { _, status in
      if given { status.pointee = .noDataNow; return nil }
      given = true; status.pointee = .haveData; return mono
    }
    let s = UnsafeBufferPointer(start: out.floatChannelData![0], count: Int(out.frameLength))
    pendLock.lock()
    pending.append(contentsOf: s)
    var frames: [[Float]] = []
    while pending.count >= frameLen { frames.append(Array(pending[0..<frameLen])); pending.removeFirst(frameLen) }
    pendLock.unlock()
    // 프레임 끝 시각이 ts이므로 앞 프레임일수록 이르다
    for (k, f) in frames.enumerated() {
      emitFrame(f[...], ts: ts - Double(frames.count - 1 - k) * Double(frameLen) / rate * 1000)
    }
  }
}

// ── 재생 ─────────────────────────────────────────────────────
let ttsQueue = DispatchQueue(label: "tts")
var generation = 0           // stop마다 증가, 이전 세대 버퍼는 버린다
var scheduledCount: [String: Int] = [:]
var synthDone: Set<String> = []
var started: Set<String> = []

func outputLatencyMs() -> Double { (engine.outputNode.presentationLatency + AVAudioSession_ioBuffer()) * 1000 }
func AVAudioSession_ioBuffer() -> Double { 0 }  // macOS에는 AVAudioSession이 없다. presentationLatency만 쓴다

func checkDone(_ id: String) {
  if synthDone.contains(id) && (scheduledCount[id] ?? 0) == 0 {
    synthDone.remove(id); scheduledCount[id] = nil
    emit(["t": "tts_done", "id": id, "ts": nowMs()])
  }
}

/// WAV 파일을 재생 포맷으로 바꿔 플레이어에 건다 (ttsQueue에서 부른다). 실패해도 tts_done을 내서 대기가 끝나게 한다
func playFile(_ id: String, _ path: String, rm: Bool) {
  let gen = generation
  defer { if rm { try? FileManager.default.removeItem(atPath: path) } }
  guard let f = try? AVAudioFile(forReading: URL(fileURLWithPath: path)),
    let inBuf = AVAudioPCMBuffer(pcmFormat: f.processingFormat, frameCapacity: AVAudioFrameCount(max(1, f.length))),
    (try? f.read(into: inBuf)) != nil, inBuf.frameLength > 0,
    let conv = AVAudioConverter(from: f.processingFormat, to: ttsFormat) else {
    emit(["t": "warn", "message": "play 실패: \(path)"])
    emit(["t": "tts_done", "id": id, "ts": nowMs()])
    return
  }
  let cap = AVAudioFrameCount(Double(inBuf.frameLength) * ttsFormat.sampleRate / f.processingFormat.sampleRate + 1024)
  guard let out = AVAudioPCMBuffer(pcmFormat: ttsFormat, frameCapacity: cap) else { return }
  var given = false
  var err: NSError?
  conv.convert(to: out, error: &err) { _, status in
    if given { status.pointee = .endOfStream; return nil }
    given = true; status.pointee = .haveData; return inBuf
  }
  if out.frameLength == 0 { emit(["t": "tts_done", "id": id, "ts": nowMs()]); return }
  scheduledCount[id, default: 0] += 1
  synthDone.insert(id)
  player.scheduleBuffer(out) {
    ttsQueue.async {
      guard gen == generation else { return }
      scheduledCount[id, default: 1] -= 1
      checkDone(id)
    }
  }
  if !started.contains(id) {
    started.insert(id)
    if !player.isPlaying { player.play() }
    emit(["t": "tts_start", "id": id, "ts": nowMs(), "lat": outputLatencyMs()])
  }
}

func stopTTS() {
  ttsQueue.async {
    generation += 1
    scheduledCount.removeAll(); synthDone.removeAll()
    player.stop()
    player.play()
    emit(["t": "tts_stopped", "ts": nowMs()])
  }
}

// ── 시작 ────────────────────────────────────────────────────
DispatchQueue.global().async {
// 맥 미니처럼 내장 마이크가 없는 맥: 엔진을 켜기 전에 바로 알린다
if micMode && AVCaptureDevice.default(for: .audio) == nil { fail("사용할 수 있는 마이크 입력이 없습니다") }
// voice processing(에코 제거)은 노드를 잇기 전에 켜야 출력 경로까지 함께 바뀐다
if micMode && useAEC {
  do { try engine.inputNode.setVoiceProcessingEnabled(true) } catch { emit(["t": "warn", "message": "voice processing 켜기 실패: \(error.localizedDescription)"]) }
  let outFmt = engine.outputNode.outputFormat(forBus: 0)
  emit(["t": "debug", "outRate": outFmt.sampleRate, "outCh": outFmt.channelCount, "inRate": engine.inputNode.outputFormat(forBus: 0).sampleRate])
  engine.connect(engine.mainMixerNode, to: engine.outputNode, format: AVAudioFormat(standardFormatWithSampleRate: outFmt.sampleRate, channels: min(2, max(1, outFmt.channelCount))))
}
engine.connect(player, to: engine.mainMixerNode, format: ttsFormat)
if args.contains("--mute") { player.volume = 0 } else if let v = arg("--volume").flatMap(Float.init) { player.volume = v }
if micMode { startMicInput() }
engine.prepare()
do { try engine.start() } catch { fail("오디오 엔진 시작 실패: \(error.localizedDescription)") }
player.play()
// 장치 구성이 바뀌면(voice processing 켜기, 이어폰 연결 등) 엔진이 멈추므로 다시 켠다
NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { _ in
  emit(["t": "debug", "event": "config_change", "running": engine.isRunning])
  // 구성 변경 뒤에는 연결 포맷이 무효가 될 수 있어 출력 경로를 다시 잇는다(안 그러면 재생 완료 콜백이 오지 않는다)
  ttsQueue.async {
    engine.stop()
    if micMode && useAEC {
      let f = engine.outputNode.outputFormat(forBus: 0)
      engine.connect(engine.mainMixerNode, to: engine.outputNode, format: AVAudioFormat(standardFormatWithSampleRate: f.sampleRate, channels: min(2, max(1, f.channelCount))))
    }
    engine.connect(player, to: engine.mainMixerNode, format: ttsFormat)
    do { try engine.start() } catch { emit(["t": "warn", "message": "엔진 재시작 실패: \(error.localizedDescription)"]) }
    player.play()
    emit(["t": "debug", "event": "restarted", "running": engine.isRunning])
  }
}
DispatchQueue.global().asyncAfter(deadline: .now() + 1) { emit(["t": "debug", "running": engine.isRunning]) }
if !micMode { startFileInput() }
emit(["t": "ready", "rate": rate, "mic": micMode, "aec": micMode && engine.inputNode.isVoiceProcessingEnabled, "outVP": engine.outputNode.isVoiceProcessingEnabled, "inCh": micMode ? Int(engine.inputNode.outputFormat(forBus: 0).channelCount) : 0])

Thread.detachNewThread {
  while let line = readLine() {
    guard let d = line.data(using: .utf8), let m = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let cmd = m["cmd"] as? String else { continue }
    switch cmd {
    case "play":
      let id = m["id"] as? String ?? "?"
      guard let path = m["path"] as? String else { continue }
      let rm = m["rm"] as? Bool ?? false
      ttsQueue.async { playFile(id, path, rm: rm) }
    case "skip":
      let id = m["id"] as? String ?? "?"
      ttsQueue.async { emit(["t": "tts_done", "id": id, "ts": nowMs()]) }
    case "stop": stopTTS()
    case "volume":
      // 재생 볼륨(0~1)을 실행 중에 바꾼다 (0이면 소리를 내지 않음)
      if let v = m["v"] as? Double { ttsQueue.async { player.volume = Float(max(0, min(1, v))) } }
    case "inject":
      let id = m["id"] as? String ?? "?"
      guard let path = m["path"] as? String, let s = loadWav16k(path) else { emit(["t": "error", "message": "inject 실패"]); continue }
      // endMs를 주면 그 위치를 말 끝(정답)으로 쓴다(잡음 섞인 파일은 에너지로 못 찾는다)
      let endIdx = (m["endMs"] as? Double).map { min(s.count, Int($0 * rate / 1000)) } ?? speechEndIndex(s)
      pendLock.lock(); injections.append(Injection(id: id, samples: s, endIdx: endIdx)); pendLock.unlock()
    case "quit": exit(0)
    default: break
    }
  }
  exit(0)
}
}
dispatchMain()
