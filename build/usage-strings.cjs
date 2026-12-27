// macOS 권한 창에 나오는 이유 문구. en은 Info.plist 기본값, ko는 ko.lproj/InfoPlist.strings로 들어간다.
module.exports = {
  app: {
    en: {
      CFBundleDisplayName: 'Maero',
      NSMicrophoneUsageDescription: 'Maero uses the microphone for dictation and voice chat. Speech is turned into text on this Mac.',
      NSSpeechRecognitionUsageDescription: 'Maero turns your speech into text on this Mac.',
      NSScreenCaptureUsageDescription: 'Maero captures the screen when you ask an agent to work in Mac apps.',
      NSAppleEventsUsageDescription: 'Agents and terminal commands you run in Maero want to control another app.',
      NSLocalNetworkUsageDescription: 'Maero connects to your phone over the local network when you turn on phone access.',
      NSDesktopFolderUsageDescription: 'Agents need access to work with files on your Desktop.',
      NSDocumentsFolderUsageDescription: 'Agents need access to work with files in your Documents folder.',
      NSDownloadsFolderUsageDescription: 'Agents need access to work with files in your Downloads folder.',
      NSRemovableVolumesUsageDescription: 'Agents need access to work with files on external drives.',
      NSNetworkVolumesUsageDescription: 'Agents need access to work with files on network drives.'
    },
    ko: {
      CFBundleDisplayName: '마에로',
      NSMicrophoneUsageDescription: '받아쓰기와 음성 대화에 마이크를 씁니다. 말한 내용은 이 Mac 안에서 글자로 바뀝니다.',
      NSSpeechRecognitionUsageDescription: '말한 내용을 이 Mac 안에서 글자로 바꿉니다.',
      NSScreenCaptureUsageDescription: '에이전트에게 Mac 앱 작업을 맡길 때 화면을 캡처합니다.',
      NSAppleEventsUsageDescription: '마에로에서 실행한 에이전트나 터미널 명령이 다른 앱을 제어하려고 합니다.',
      NSLocalNetworkUsageDescription: '폰 접속을 켜면 같은 네트워크에 있는 폰과 연결합니다.',
      NSDesktopFolderUsageDescription: '에이전트가 데스크탑의 파일로 작업하려면 접근 권한이 필요합니다.',
      NSDocumentsFolderUsageDescription: '에이전트가 문서 폴더의 파일로 작업하려면 접근 권한이 필요합니다.',
      NSDownloadsFolderUsageDescription: '에이전트가 다운로드 폴더의 파일로 작업하려면 접근 권한이 필요합니다.',
      NSRemovableVolumesUsageDescription: '에이전트가 외장 디스크의 파일로 작업하려면 접근 권한이 필요합니다.',
      NSNetworkVolumesUsageDescription: '에이전트가 네트워크 디스크의 파일로 작업하려면 접근 권한이 필요합니다.'
    }
  },
  dictation: {
    en: {
      CFBundleDisplayName: 'Maero Dictation',
      NSMicrophoneUsageDescription: 'Maero uses the microphone to type what you say into the chat box. Speech is processed on this Mac.',
      NSSpeechRecognitionUsageDescription: 'Maero turns your speech into text on this Mac. Audio is not sent anywhere.'
    },
    ko: {
      CFBundleDisplayName: '마에로 받아쓰기',
      NSMicrophoneUsageDescription: '말한 내용을 채팅 입력창에 받아쓰려면 마이크가 필요합니다. 음성은 이 Mac 안에서만 처리됩니다.',
      NSSpeechRecognitionUsageDescription: '말한 내용을 이 Mac 안에서 글자로 바꿉니다. 음성은 외부로 보내지 않습니다.'
    }
  },
  voice: {
    en: {
      CFBundleDisplayName: 'Maero Voice Chat',
      NSMicrophoneUsageDescription: 'Maero uses the microphone to hear you during voice chat. Speech is turned into text on this Mac.',
      NSSpeechRecognitionUsageDescription: 'Maero turns your speech into text on this Mac. Audio is not sent anywhere.'
    },
    ko: {
      CFBundleDisplayName: '마에로 음성 대화',
      NSMicrophoneUsageDescription: '음성 대화에서 말을 들으려면 마이크가 필요합니다. 말한 내용은 이 Mac 안에서 글자로 바뀝니다.',
      NSSpeechRecognitionUsageDescription: '말한 내용을 이 Mac 안에서 글자로 바꿉니다. 음성은 외부로 보내지 않습니다.'
    }
  }
}
