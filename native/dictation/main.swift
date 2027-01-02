// 마에로 받아쓰기 헬퍼.
//
// Apple 온디바이스 음성 인식으로 마이크 음성을 글자로 바꿔 stdout에 JSON 한 줄씩 낸다.
//   {"type":"ready","engine":"analyzer"|"sfspeech"|"vad"}
//   {"type":"segment","path":"...","ms":1234,"voicedMs":600}     (--engine vad: 말 조각 WAV, 인식은 main이 고른 엔진으로)
//   {"type":"vad","speaking":true|false}
//   {"type":"status","message":"..."}           (모델 내려받기 등)
//   {"type":"partial","text":"..."}             (아직 확정 안 된 현재 구간 전체)
//   {"type":"final","text":"..."}               (확정된 구간, 다음 partial은 새 구간)
//   {"type":"error","code":"mic-denied"|"speech-denied"|"unsupported"|"failed","message":"..."}
//   {"type":"stopped"}
// stdin에 "stop" 줄이 오거나 stdin이 닫히거나 SIGTERM을 받으면 남은 음성을 확정하고 끝낸다.
//
// 엔진: --engine vad면 인식 없이 말 조각만 자른다(Apple 말고 모든 엔진이 쓴다). 그 밖에는 macOS 26+에서 SpeechAnalyzer/SpeechTranscriber(한국어 지원 시), 아니면
// SFSpeechRecognizer(requiresOnDeviceRecognition = true). 클라우드 인식은 쓰지 않는다.
//
// 권한: IDE(Electron)가 터미널이나 다른 앱에서 실행되면 TCC가 권한을 그 앱에 묻는다.
// 그래서 처음 실행되면 자기 자신을 "책임 프로세스 위임 해제"(responsibility disclaim)로 다시 띄워
// 이 헬퍼 번들(Info.plist의 사용 설명 문자열)이 직접 마이크·음성 인식 권한을 받게 한다.

import AVFoundation
import Darwin
import Foundation
import Speech

setvbuf(stdout, nil, _IOLBF, 0)

let outLock = NSLock()
func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj),
    let line = String(data: data, encoding: .utf8)
  else { return }
  outLock.lock()
  print(line)
  fflush(stdout)
  outLock.unlock()
}

func fail(_ code: String, _ message: String, exitCode: Int32 = 2) -> Never {
  emit(["type": "error", "code": code, "message": message])
  emit(["type": "stopped"])
  exit(exitCode)
}

let args = CommandLine.arguments
func argValue(_ name: String) -> String? {
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}

// ── 1. 책임 프로세스 위임 해제로 다시 띄우기 ─────────────────────────────

typealias DisclaimFn = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32

func respawnDisclaimed() -> Never {
  let path = Bundle.main.executablePath ?? args[0]
  var attr: posix_spawnattr_t? = nil
  posix_spawnattr_init(&attr)
  let rtldDefault = UnsafeMutableRawPointer(bitPattern: -2)  // RTLD_DEFAULT
  if let sym = dlsym(rtldDefault, "responsibility_spawnattrs_setdisclaim") {
    _ = unsafeBitCast(sym, to: DisclaimFn.self)(&attr, 1)
  }
  var env = ProcessInfo.processInfo.environment
  env["RIDE_DICTATION_CHILD"] = "1"
  let envStrs = env.map { "\($0.key)=\($0.value)" }
  var cArgs: [UnsafeMutablePointer<CChar>?] = args.map { strdup($0) } + [nil]
  var cEnv: [UnsafeMutablePointer<CChar>?] = envStrs.map { strdup($0) } + [nil]
  var pid: pid_t = 0
  let rc = posix_spawn(&pid, path, nil, &attr, &cArgs, &cEnv)
  posix_spawnattr_destroy(&attr)
  if rc != 0 { fail("failed", "받아쓰기 도우미를 다시 켜지 못했습니다 (코드 \(rc))") }
  // 종료 신호는 자식에게 넘긴다 (자식이 남은 음성을 확정하고 끝낸다)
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
    let code: Int32 = (status & 0x7f) == 0 ? (status >> 8) & 0xff : 128 + (status & 0x7f)
    exit(code)
  }
  dispatchMain()
}

var signalSources: [DispatchSourceSignal] = []

if ProcessInfo.processInfo.environment["RIDE_DICTATION_CHILD"] == nil && !args.contains("--no-disclaim") {
  respawnDisclaimed()
}

// ── 2. 공통: 종료 요청 ───────────────────────────────────────────────

let localeId = argValue("--locale") ?? "ko-KR"
let enginePref = argValue("--engine") ?? "auto"
let locale = Locale(identifier: localeId)

var stopHandler: (() -> Void)? = nil
var stopRequested = false
func requestStop() {
  DispatchQueue.main.async {
    if stopRequested { return }
    stopRequested = true
    if let h = stopHandler { h() } else {
      emit(["type": "stopped"])
      exit(0)
    }
  }
}

for sig in [SIGTERM, SIGINT, SIGHUP] {
  signal(sig, SIG_IGN)
  let src = DispatchSource.makeSignalSource(signal: sig, queue: .main)
  src.setEventHandler { requestStop() }
  src.resume()
  signalSources.append(src)
}

Thread.detachNewThread {
  while let line = readLine() {
    if line.trimmingCharacters(in: .whitespaces) == "stop" { break }
  }
  requestStop()
}

// ── 3. 권한 ─────────────────────────────────────────────────────────

func ensureMicrophone() async {
  switch AVCaptureDevice.authorizationStatus(for: .audio) {
  case .authorized: return
  case .notDetermined:
    let ok = await AVCaptureDevice.requestAccess(for: .audio)
    if !ok { fail("mic-denied", "마이크 권한이 거부됐습니다") }
  default:
    fail("mic-denied", "마이크 권한이 없습니다")
  }
}

func ensureSpeechAuth() async {
  let status: SFSpeechRecognizerAuthorizationStatus = await withCheckedContinuation { c in
    SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) }
  }
  switch status {
  case .authorized: return
  case .restricted: fail("speech-denied", "이 Mac에서는 음성 인식이 제한돼 있습니다")
  default: fail("speech-denied", "음성 인식 권한이 거부됐습니다")
  }
}

// ── 4. 마이크 입력 ──────────────────────────────────────────────────

let audioEngine = AVAudioEngine()
/// 시험용: --file <오디오 파일>이면 마이크 대신 파일을 실시간 속도로 흘리고, 끝나면 멈춘다
let testFile = argValue("--file")
var testAudio: AVAudioFile? = nil
if let testFile {
  do { testAudio = try AVAudioFile(forReading: URL(fileURLWithPath: testFile)) } catch { fail("failed", "시험 파일을 열지 못했습니다: \(error.localizedDescription)") }
}

func inputFormat() -> AVAudioFormat {
  testAudio?.processingFormat ?? audioEngine.inputNode.outputFormat(forBus: 0)
}

func startMic(_ onBuffer: @escaping (AVAudioPCMBuffer) -> Void) {
  if let file = testAudio {
    Thread.detachNewThread {
      let chunk: AVAudioFrameCount = 4096
      while !stopRequested {
        guard let buf = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: chunk),
          (try? file.read(into: buf, frameCount: chunk)) != nil, buf.frameLength > 0
        else { break }
        onBuffer(buf)
        Thread.sleep(forTimeInterval: Double(buf.frameLength) / file.processingFormat.sampleRate)
      }
      Thread.sleep(forTimeInterval: 0.5)
      requestStop()
    }
    return
  }
  let input = audioEngine.inputNode
  let format = input.outputFormat(forBus: 0)
  if format.sampleRate == 0 || format.channelCount == 0 { fail("failed", "사용할 수 있는 마이크 입력이 없습니다") }
  input.installTap(onBus: 0, bufferSize: 2048, format: format) { buf, _ in onBuffer(buf) }
  audioEngine.prepare()
  do { try audioEngine.start() } catch { fail("failed", "마이크를 시작하지 못했습니다: \(error.localizedDescription)") }
}

func stopMic() {
  if testAudio != nil { return }
  audioEngine.inputNode.removeTap(onBus: 0)
  audioEngine.stop()
}

// ── 5a. SpeechAnalyzer (macOS 26+) ───────────────────────────────────

@available(macOS 26.0, *)
func analyzerSupported() async -> Locale? {
  guard SpeechTranscriber.isAvailable else { return nil }
  return await SpeechTranscriber.supportedLocale(equivalentTo: locale)
}

@available(macOS 26.0, *)
func runAnalyzer(_ loc: Locale) async {
  let transcriber = SpeechTranscriber(locale: loc, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
  do {
    if let req = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
      emit(["type": "status", "message": "한국어 음성 모델을 내려받는 중"])
      try await req.downloadAndInstall()
    }
  } catch {
    fail("failed", "음성 모델을 준비하지 못했습니다: \(error.localizedDescription)")
  }
  let analyzer = SpeechAnalyzer(modules: [transcriber])
  guard let target = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
    fail("failed", "음성 분석 형식을 정하지 못했습니다")
  }
  let (stream, cont) = AsyncStream<AnalyzerInput>.makeStream()

  let resultsTask = Task {
    do {
      for try await r in transcriber.results {
        let text = String(r.text.characters)
        emit(["type": r.isFinal ? "final" : "partial", "text": text])
      }
    } catch {
      if !stopRequested { emit(["type": "error", "code": "failed", "message": "인식 중 오류: \(error.localizedDescription)"]) }
    }
  }

  try? await analyzer.prepareToAnalyze(in: target)
  do { try await analyzer.start(inputSequence: stream) } catch {
    fail("failed", "음성 분석을 시작하지 못했습니다: \(error.localizedDescription)")
  }

  let inFormat = inputFormat()
  let converter = AVAudioConverter(from: inFormat, to: target)
  startMic { buf in
    guard let converter else { return }
    let ratio = target.sampleRate / inFormat.sampleRate
    let cap = AVAudioFrameCount(Double(buf.frameLength) * ratio) + 32
    guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: cap) else { return }
    var fed = false
    var err: NSError?
    converter.convert(to: out, error: &err) { _, status in
      if fed { status.pointee = .noDataNow; return nil }
      fed = true
      status.pointee = .haveData
      return buf
    }
    if err == nil && out.frameLength > 0 { cont.yield(AnalyzerInput(buffer: out)) }
  }

  stopHandler = {
    stopMic()
    cont.finish()
    Task {
      try? await analyzer.finalizeAndFinishThroughEndOfInput()
      _ = await resultsTask.result
      emit(["type": "stopped"])
      exit(0)
    }
  }
  emit(["type": "ready", "engine": "analyzer"])
  if stopRequested { stopHandler?() }
}

// ── 5b. SFSpeechRecognizer 온디바이스 ────────────────────────────────

var sfTask: SFSpeechRecognitionTask? = nil

func runSFSpeech() async {
  await ensureSpeechAuth()
  guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.isAvailable else {
    fail("unsupported", "\(localeId) 음성 인식기를 쓸 수 없습니다")
  }
  guard recognizer.supportsOnDeviceRecognition else {
    fail("unsupported", "이 Mac은 \(localeId) 온디바이스 인식을 지원하지 않습니다 (클라우드 인식은 쓰지 않습니다)")
  }
  let request = SFSpeechAudioBufferRecognitionRequest()
  request.requiresOnDeviceRecognition = true
  request.shouldReportPartialResults = true
  request.addsPunctuation = true

  var last = ""
  var finished = false
  let done = {
    if finished { return }
    finished = true
    emit(["type": "stopped"])
    exit(0)
  }
  sfTask = recognizer.recognitionTask(with: request) { result, error in
    if let result {
      let text = result.bestTranscription.formattedString
      // 긴 침묵 뒤 인식기가 처음부터 다시 쓰는 경우: 앞 구간을 확정하고 새 구간으로
      if !last.isEmpty && !text.hasPrefix(String(last.prefix(4))) && text.count < last.count / 2 {
        emit(["type": "final", "text": last])
      }
      last = text
      if result.isFinal {
        emit(["type": "final", "text": text])
        last = ""
        DispatchQueue.main.async { done() }
        return
      }
      emit(["type": "partial", "text": text])
    }
    if let error {
      if !stopRequested { emit(["type": "error", "code": "failed", "message": "인식 중 오류: \(error.localizedDescription)"]) }
      if !last.isEmpty { emit(["type": "final", "text": last]); last = "" }
      DispatchQueue.main.async { done() }
    }
  }
  startMic { buf in request.append(buf) }
  stopHandler = {
    stopMic()
    request.endAudio()
    // 확정 결과가 안 오면 2초 뒤 끝낸다
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
      if !last.isEmpty { emit(["type": "final", "text": last]); last = "" }
      done()
    }
  }
  emit(["type": "ready", "engine": "sfspeech"])
  if stopRequested { stopHandler?() }
}

// ── 5c. VAD 조각 모드 (whisper 엔진용) ───────────────────────────────
// 인식은 하지 않는다. 마이크를 16kHz 모노로 바꿔 에너지 기반 VAD로 말 조각을 자르고,
// 조각마다 WAV 파일을 --out-dir에 써서 {"type":"segment","path":...,"ms":...}를 낸다.
// 인식(whisper.cpp)은 main 프로세스가 한다.

func writeWav(_ samples: [Float], to url: URL, rate: Int) throws {
  var d = Data()
  func u32(_ v: UInt32) { var x = v.littleEndian; d.append(Data(bytes: &x, count: 4)) }
  func u16(_ v: UInt16) { var x = v.littleEndian; d.append(Data(bytes: &x, count: 2)) }
  let bytes = UInt32(samples.count * 2)
  d.append("RIFF".data(using: .ascii)!); u32(36 + bytes); d.append("WAVE".data(using: .ascii)!)
  d.append("fmt ".data(using: .ascii)!); u32(16); u16(1); u16(1); u32(UInt32(rate)); u32(UInt32(rate * 2)); u16(2); u16(16)
  d.append("data".data(using: .ascii)!); u32(bytes)
  var pcm = [Int16](repeating: 0, count: samples.count)
  for i in 0..<samples.count { pcm[i] = Int16(max(-1, min(1, samples[i])) * 32767) }
  pcm.withUnsafeBufferPointer { d.append(Data(buffer: $0)) }
  try d.write(to: url)
}

final class Segmenter {
  let rate = 16000
  let frame = 480  // 30ms
  let silenceFrames: Int
  let maxFrames: Int
  let preRoll = 17  // 510ms (말 시작을 늦게 잡아도 앞 음절이 잘리지 않게)
  let minVoicedFrames = 4  // 120ms. "네" 한마디는 유성음이 270ms 안팎이다. 360ms보다 짧은 것은 main이 말소리인지 한 번 더 본다 (voice/speech-check.ts)
  let outDir: URL
  var pending: [Float] = []
  var history: [[Float]] = []  // 말 시작 전 프레임 (pre-roll)
  var seg: [Float] = []
  var inSpeech = false
  var speechRun = 0
  var recent: [Bool] = []  // 최근 6프레임이 유성음이었는지
  var silenceRun = 0
  var speechFrames = 0
  var segFrames = 0
  var floorDb: Float = -50
  var count = 0

  init(outDir: URL, silenceMs: Int, maxSec: Int) {
    self.outDir = outDir
    silenceFrames = max(5, silenceMs / 30)
    maxFrames = maxSec * 1000 / 30
  }

  func feed(_ samples: [Float]) {
    pending.append(contentsOf: samples)
    while pending.count >= frame {
      let f = Array(pending[0..<frame])
      pending.removeFirst(frame)
      process(f)
    }
  }

  /// 프레임 하나 판정.
  /// - 소리 크기(dBFS)를 배경 소음 수준(floorDb)과 비교한다. floorDb는 늘 따라간다: 더 조용해지면 빨리, 시끄러워지면 천천히
  ///   (그래서 팬·에어컨처럼 계속되는 소음이 커져도 몇 초 뒤엔 말로 보지 않는다).
  /// - 시작은 floor+12dB, 유지는 floor+7dB (히스테리시스). 절대 하한도 둔다.
  /// - 영교차율(ZCR)이 낮은 프레임만 유성음(말소리)으로 센다. 키보드 딸깍·숨소리·옷 스침 같은 넓은 대역 잡음은 ZCR이 높다.
  func process(_ f: [Float]) {
    var sum: Float = 0
    var zc = 0
    for i in 0..<f.count {
      sum += f[i] * f[i]
      if i > 0 && (f[i] >= 0) != (f[i - 1] >= 0) { zc += 1 }
    }
    let db = 10 * log10(max(sum / Float(f.count), 1e-10))
    let zcr = Float(zc) / Float(f.count)
    if db < floorDb { floorDb += 0.1 * (db - floorDb) } else { floorDb += (inSpeech ? 0.002 : 0.01) * (db - floorDb) }
    floorDb = min(max(floorDb, -80), -25)
    let startLoud = db > max(floorDb + 12, -48)
    let keepLoud = db > max(floorDb + 7, -52)
    let voiced = keepLoud && zcr < 0.28
    if !inSpeech {
      history.append(f)
      if history.count > preRoll { history.removeFirst() }
      // 최근 6프레임(180ms) 중 4프레임 이상 유성음이면 말 시작 (ㅋ·ㅅ 같은 자음 한두 프레임에 끊기지 않게)
      recent.append(startLoud && zcr < 0.28)
      if recent.count > 6 { recent.removeFirst() }
      speechRun = recent.filter { $0 }.count
      if speechRun >= 4 {
        inSpeech = true
        seg = history.flatMap { $0 }
        segFrames = history.count
        speechFrames = speechRun
        silenceRun = 0
        history.removeAll()
        recent.removeAll()
        emit(["type": "vad", "speaking": true])
      }
      return
    }
    seg.append(contentsOf: f)
    segFrames += 1
    if voiced { speechFrames += 1 }
    silenceRun = keepLoud ? 0 : silenceRun + 1
    if silenceRun >= silenceFrames || segFrames >= maxFrames { close() }
  }

  /// 현재 조각을 닫는다 (끝의 무음은 200ms만 남긴다)
  func close() {
    guard inSpeech else { return }
    inSpeech = false
    speechRun = 0
    let trim = max(0, silenceRun - 7) * frame
    if trim > 0 && trim < seg.count { seg.removeLast(trim) }
    let samples = seg
    seg = []
    emit(["type": "vad", "speaking": false])
    // 유성음이 0.12초 미만이거나 조각의 15% 미만이면 말이 아닌 소음으로 보고 버린다
    let voicedRatio = Float(speechFrames) / Float(max(segFrames, 1))
    if speechFrames < minVoicedFrames || voicedRatio < 0.15 {
      emit(["type": "dropped", "ms": samples.count * 1000 / rate, "voicedMs": speechFrames * 30])
      return
    }
    count += 1
    let url = outDir.appendingPathComponent(String(format: "seg-%04d.wav", count))
    do {
      try writeWav(samples, to: url, rate: rate)
      emit(["type": "segment", "path": url.path, "ms": samples.count * 1000 / rate, "voicedMs": speechFrames * 30, "at": Int(Date().timeIntervalSince1970 * 1000)])
    } catch {
      emit(["type": "error", "code": "failed", "message": "조각 파일을 쓰지 못했습니다: \(error.localizedDescription)"])
    }
  }
}

func runVad() {
  guard let dir = argValue("--out-dir") else { fail("failed", "--out-dir가 필요합니다") }
  let outDir = URL(fileURLWithPath: dir)
  try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
  let silenceMs = Int(argValue("--silence-ms") ?? "") ?? 700
  let seg = Segmenter(outDir: outDir, silenceMs: silenceMs, maxSec: 25)
  let q = DispatchQueue(label: "vad")
  let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16000, channels: 1, interleaved: false)!
  let inFormat = inputFormat()
  guard let converter = AVAudioConverter(from: inFormat, to: target) else { fail("failed", "오디오 형식을 바꿀 수 없습니다") }
  startMic { buf in
    let cap = AVAudioFrameCount(Double(buf.frameLength) * 16000 / inFormat.sampleRate) + 32
    guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: cap) else { return }
    var fed = false
    var err: NSError?
    converter.convert(to: out, error: &err) { _, status in
      if fed { status.pointee = .noDataNow; return nil }
      fed = true
      status.pointee = .haveData
      return buf
    }
    guard err == nil, out.frameLength > 0, let ch = out.floatChannelData else { return }
    let samples = Array(UnsafeBufferPointer(start: ch[0], count: Int(out.frameLength)))
    q.async { seg.feed(samples) }
  }
  stopHandler = {
    stopMic()
    q.async {
      seg.close()
      emit(["type": "stopped"])
      exit(0)
    }
  }
  emit(["type": "ready", "engine": "vad"])
  if stopRequested { stopHandler?() }
}

// ── 6. 시작 ─────────────────────────────────────────────────────────

if args.contains("--check") {
  // 권한을 묻지 않고 상태만 알려 준다
  let mic = AVCaptureDevice.authorizationStatus(for: .audio).rawValue
  let speech = SFSpeechRecognizer.authorizationStatus().rawValue
  var analyzer = false
  let sem = DispatchSemaphore(value: 0)
  Task {
    if #available(macOS 26.0, *) { analyzer = await analyzerSupported() != nil }
    sem.signal()
  }
  sem.wait()
  let onDevice = SFSpeechRecognizer(locale: locale)?.supportsOnDeviceRecognition ?? false
  emit(["type": "check", "mic": mic, "speech": speech, "analyzer": analyzer, "sfspeechOnDevice": onDevice])
  exit(0)
}

Task { @MainActor in
  if testAudio == nil { await ensureMicrophone() }
  if enginePref == "vad" {
    runVad()
  } else if enginePref != "sfspeech", #available(macOS 26.0, *), let loc = await analyzerSupported() {
    await runAnalyzer(loc)
  } else if enginePref == "analyzer" {
    fail("unsupported", "이 macOS에서는 SpeechAnalyzer로 \(localeId)를 인식할 수 없습니다")
  } else {
    await runSFSpeech()
  }
}

dispatchMain()
