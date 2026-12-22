/** Loopback-only chat fixture for the disposable DSH Web profile in host.mjs. */
import { createServer } from 'node:http'
import { once } from 'node:events'

export const replyLink = 'https://github.com/octo-lab/harbor/pull/132'

export async function createModel() {
  const model = 'bgh-local'
  let calls = 0, nextTool = false
  let expected, matched = false
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' ||
      req.headers.authorization !== 'Bearer local-fixture') {
      res.writeHead(404).end()
      return
    }
    // Only inspect the opted-in synthetic user message in memory. Never log or retain prompts.
    if (expected) {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const { messages } = JSON.parse(Buffer.concat(chunks))
      const users = messages.filter(m => m.role === 'user').map(({ content }) =>
        typeof content === 'string' ? content : content.map(part => part.text).join('\n'))
      matched = users.some(user => expected.every(text => user.includes(text)))
      if (!matched) console.log('  synthetic user message checks', users.map(user => expected.map(text =>
        user.includes(text) ? 'yes' : user.includes(text.replace(/^> /u, '')) ? 'unprefixed' : 'missing')))
      expected = undefined
    } else req.resume()
    const id = 'chatcmpl-local-' + ++calls
    const chunk = (delta, finish_reason = null) => 'data: ' + JSON.stringify({
      id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model,
      choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n'
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    if (nextTool) {
      nextTool = false
      const args = { repo: 'octo-lab/harbor', title: '补充输入法组合键测试', body: '复核 Windows 和 macOS 上的回车行为。' }
      const call = { index: 0, id: 'call-' + calls, type: 'function',
        function: { name: 'bgh_issue_create', arguments: JSON.stringify(args) } }
      res.end(chunk({ role: 'assistant', tool_calls: [call] }) + chunk({}, 'tool_calls') + 'data: [DONE]\n\n')
      return
    }
    res.end(chunk({ role: 'assistant', content: '<' + replyLink + '>' }) + chunk({}, 'stop') + 'data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port + '/v1'
  return {
    patches: [
      { id: 'llm-deepseek', disabled: true },
      { id: 'llm-deepseek-account', disabled: true },
      { id: 'session-title-llm', disabled: true },
      { id: 'llm-pi-ai', config: { providers: { [model]: {
        api: 'openai-completions', apiKeyEnv: 'BGH_VISUAL_MODEL_KEY', baseURL, models: [{ id: model }],
      } } } },
      { id: 'agent-default-model', config: { provider: model, model } },
    ],
    get calls() { return calls },
    expectUserText(...fragments) { expected = fragments; matched = false },
    get matched() { return matched },
    requestIssue() { nextTool = true },
    async dispose() {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    },
  }
}
