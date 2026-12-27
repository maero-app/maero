#!/usr/bin/env node
// 실제 CLI 2.1.354의 stream-json에서 뽑은 이벤트 모양만 되풀이하는 가짜 claude (화면 캡처·단위 시험용, 모델 호출 없음).
// SLOW면 0.3초마다 한 줄씩 3초 동안 답한다. 메시지에 START가 있으면 서브에이전트 2개와 백그라운드 명령 1개를, ONLYCMD면 명령 1개만 띄운 채 턴을 끝내고, FINISH면 완료·실패·중지로 마무리한다.
const rl = require('node:readline').createInterface({ input: process.stdin })
process.on('SIGINT', () => process.exit(0))
const out = (o) => console.log(JSON.stringify(o))
const sys = (subtype, o) => out({ type: 'system', subtype, ...o })
const use = (id, name, input, parent = null) => out({ type: 'assistant', parent_tool_use_id: parent, message: { id: 'm-' + id, content: [{ type: 'tool_use', id, name, input }] } })
const result = (id, text) => out({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } })
const say = (id, text) => out({ type: 'assistant', parent_tool_use_id: null, message: { id, content: [{ type: 'text', text }] } })
const done = () => out({ type: 'result', is_error: false, usage: {} })
// 실제 CLI처럼 세션·턴마다 다른 id를 쓴다
let run = 0
const id = (name) => `${name}_${process.pid}_${run}`
const AGENTS = [['toolu_A', 'agent1', '참고 자료 조사'], ['toolu_B', 'agent2', '설정 파일 점검']]
const live = new Map()
const changed = () => sys('background_tasks_changed', { tasks: [...live].map(([task_id, [task_type, description]]) => ({ task_id, task_type, description })) })
const end = (task_id, tool_use_id, status, summary) => {
  live.delete(task_id)
  sys('task_updated', { task_id, patch: { status: status === 'stopped' ? 'killed' : status, end_time: Date.now() } })
  sys('task_notification', { task_id, tool_use_id, status, output_file: '/tmp/x.output', summary })
  changed()
}
sys('init', { session_id: 'fake-' + process.pid })
rl.on('line', (line) => {
  if (line.includes('SLOW')) {
    let n = 0
    const at = Date.now()
    const tick = setInterval(() => {
      say(`m-slow-${at}-${++n}`, `${n}번째 줄을 썼습니다.`)
      if (n < 10) return
      clearInterval(tick)
      done()
    }, 300)
  } else if (line.includes('ONLYCMD')) {
    // 서브에이전트 없이 백그라운드 명령 하나만 띄우고 턴을 끝낸다
    run++
    use(id('toolu_C'), 'Bash', { command: 'npm run watch', description: '화면 자동 빌드', run_in_background: true })
    live.set(id('bash1'), ['local_bash', '화면 자동 빌드'])
    changed()
    sys('task_started', { task_id: id('bash1'), tool_use_id: id('toolu_C'), description: '화면 자동 빌드', is_backgrounded: true, task_type: 'local_bash' })
    result(id('toolu_C'), 'Command running in background with ID: ' + id('bash1'))
    say('m-cmd', '자동 빌드를 켰습니다.')
    done()
  } else if (line.includes('START')) {
    run++
    for (const [tool, name, description] of AGENTS) {
      const task = id(name)
      use(id(tool), 'Agent', { description, subagent_type: 'Explore', prompt: '조사해 줘' })
      live.set(task, ['local_agent', description])
      changed()
      sys('task_started', { task_id: task, tool_use_id: id(tool), description, subagent_type: 'Explore', is_backgrounded: true, spawn_depth: 1, task_type: 'local_agent' })
      result(id(tool), [{ type: 'text', text: 'Async agent launched successfully.' }])
    }
    use(id('toolu_C'), 'Bash', { command: 'npm run watch -- --token=abcd1234secret', description: '화면 자동 빌드', run_in_background: true })
    live.set(id('bash1'), ['local_bash', '화면 자동 빌드'])
    changed()
    sys('task_started', { task_id: id('bash1'), tool_use_id: id('toolu_C'), description: '화면 자동 빌드', is_backgrounded: true, task_type: 'local_bash' })
    result(id('toolu_C'), 'Command running in background with ID: ' + id('bash1'))
    use(id('toolu_i'), 'Grep', { pattern: 'foo' }, id('toolu_A'))
    out({ type: 'user', parent_tool_use_id: id('toolu_A'), message: { content: [{ type: 'tool_result', tool_use_id: id('toolu_i'), content: '3건' }] } })
    sys('task_progress', { task_id: id('agent1'), tool_use_id: id('toolu_A'), description: 'Searching for foo', usage: { tool_uses: 1 }, last_tool_name: 'Grep' })
    say('m-end', '두 가지 조사를 맡기고 자동 빌드를 켰습니다. 끝나면 알려 드릴게요.')
    done()
  } else if (line.includes('FINISH')) {
    end(id('agent1'), id('toolu_A'), 'completed', '자료 12건을 찾았습니다.')
    end(id('agent2'), id('toolu_B'), 'stopped', '설정 파일 점검')
    end(id('bash1'), id('toolu_C'), 'failed', 'Background command "화면 자동 빌드" failed with exit code 1')
    say('m-end2', '모두 끝났습니다.')
    done()
  } else {
    say('m-ok-' + Date.now(), '확인했습니다.')
    done()
  }
})
