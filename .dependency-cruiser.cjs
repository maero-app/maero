/** dependency-cruiser 설정: 아키텍처 규칙 검사 + 모듈 그래프 생성 */
module.exports = {
  forbidden: [
    {
      name: 'renderer-no-main',
      comment: '렌더러는 메인 프로세스 코드를 직접 import하지 않는다 (preload API만 사용)',
      severity: 'error',
      from: { path: '^src/renderer' },
      to: { path: '^src/(main|preload)' }
    },
    {
      name: 'renderer-no-node',
      comment: '렌더러는 Node 내장 모듈과 node-pty를 쓰지 않는다 (sandbox)',
      severity: 'error',
      from: { path: '^src/renderer' },
      to: { dependencyTypes: ['core'] }
    },
    {
      name: 'shared-is-leaf',
      comment: 'shared는 타입/순수 코드만: 다른 계층을 import하지 않는다',
      severity: 'error',
      from: { path: '^src/shared' },
      to: { path: '^src/(main|preload|renderer)' }
    },
    {
      name: 'remote-mac-only-from-index',
      comment: '상대 맥에 붙는 통로는 화면(IPC)만 쓴다: AI 도구, MCP, 훅, 폰 서버가 import하지 못하게 한다. link.ts는 링크 글을 만들고 읽기만 한다',
      severity: 'error',
      from: { path: '^src/main', pathNot: '^src/main/(remote-mac/|index\\.ts$)' },
      to: { path: '^src/main/remote-mac/', pathNot: '^src/main/remote-mac/link\\.ts$' }
    },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } }
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.d\\.ts$|\\.css$' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    reporterOptions: { mermaid: { minify: false } }
  }
}
