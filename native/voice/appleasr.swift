// Apple 온디바이스 음성 인식(SpeechAnalyzer + SpeechTranscriber): WAV 경로를 받아 파일마다 글자와 처리 시간(ms)을 JSON 한 줄씩 낸다.
//   appleasr [--locale ko-KR] --stdin        (경로를 stdin으로 한 줄씩. 앱이 이렇게 쓴다)
//   appleasr [--locale ko-KR] a.wav b.wav
//   appleasr [--locale ko-KR] --check        이 Mac이 인식을 지원하는지만 본다. 권한을 묻거나 모델을 받지 않는다
//     → {"t":"check","available":true|false,"locale":true|false}
import AVFoundation
import Foundation
import Speech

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
func out(_ o: [String: Any]) {
  let d = try! JSONSerialization.data(withJSONObject: o)
  print(String(data: d, encoding: .utf8)!)
}

var fileArgs = Array(CommandLine.arguments.dropFirst())
var localeId = "ko-KR"
if let i = fileArgs.firstIndex(of: "--locale"), i + 1 < fileArgs.count {
  localeId = fileArgs[i + 1]
  fileArgs.removeSubrange(i...(i + 1))
}

@available(macOS 26.0, *)
func run() async {
  if fileArgs.contains("--check") {
    let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: localeId)) != nil
    out(["t": "check", "available": SpeechTranscriber.isAvailable, "locale": locale])
    return
  }
  let auth = SFSpeechRecognizer.authorizationStatus()
  out(["t": "auth", "status": auth.rawValue])
  guard let loc = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: localeId)) else {
    out(["t": "error", "message": "이 Mac은 \(localeId) 음성 인식을 지원하지 않습니다"]); exit(2)
  }
  let probe = SpeechTranscriber(locale: loc, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
  do {
    if let req = try await AssetInventory.assetInstallationRequest(supporting: [probe]) {
      out(["t": "status", "message": "모델 내려받는 중"])
      try await req.downloadAndInstall()
    }
  } catch { out(["t": "error", "message": "음성 인식 모델을 준비하지 못했습니다: \(error.localizedDescription)"]); exit(2) }
  // --stdin: 경로를 한 줄씩 받아 처리(상주 모드)
  var paths: AnyIterator<String>
  if fileArgs.contains("--stdin") {
    out(["t": "ready"])
    paths = AnyIterator { readLine() }
  } else {
    paths = AnyIterator(fileArgs.filter { !$0.hasPrefix("--") }.makeIterator())
  }
  for path in paths {
    do {
      let t0 = Date()
      let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
      let tr = SpeechTranscriber(locale: loc, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
      let analyzer = SpeechAnalyzer(modules: [tr])
      let collect = Task { () -> String in
        var s = ""
        for try await r in tr.results where r.isFinal { s += String(r.text.characters) }
        return s
      }
      if let last = try await analyzer.analyzeSequence(from: file) {
        try await analyzer.finalizeAndFinish(through: last)
      } else {
        await analyzer.cancelAndFinishNow()
      }
      let text = try await collect.value
      out(["t": "result", "path": path, "text": text, "ms": Date().timeIntervalSince(t0) * 1000])
    } catch {
      out(["t": "result", "path": path, "text": "", "error": "\(error)"])
    }
  }
}

if #available(macOS 26.0, *) {
  Task { await run(); exit(0) }
  dispatchMain()
} else {
  out(["t": "error", "message": "macOS 26 이상이 필요합니다"]); exit(2)
}
