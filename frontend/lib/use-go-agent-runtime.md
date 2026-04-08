# use-go-agent-runtime

Custom React hook ที่เชื่อม **assistant-ui** เข้ากับ **Go agent-sdk-go** backend ผ่าน SSE streaming

---

## สรุปภาพรวม

```
Browser (assistant-ui)
  └─ useGoAgentRuntime(baseUrl)
       └─ useLocalRuntime(adapter)
            └─ ChatModelAdapter.run()
                 └─ POST /api/v1/agent/stream  →  Go Backend (SSE)
```

---

## Public API

### `useGoAgentRuntime(baseUrl, opts?)`

Hook หลักสำหรับใช้งาน ส่งคืน `AssistantRuntime` ของ assistant-ui

```tsx
const runtime = useGoAgentRuntime("http://localhost:8088");
return (
  <AssistantRuntimeProvider runtime={runtime}>
    <Thread />
  </AssistantRuntimeProvider>
);
```

### `GoAgentRuntimeOptions`

| Option | Type | คำอธิบาย |
|---|---|---|
| `headers` | `Record<string, string>` หรือ `() => Record / Promise<Record>` | Header พิเศษ เช่น Authorization token |
| `onToolCall` | `(name, args) => void` | Callback เมื่อ tool ทำงานสำเร็จ |
| `onError` | `(error) => void` | Callback เมื่อ backend ส่ง error event |

---

## ฟังก์ชัน Internal

### `extractInput(options)`

ดึง text ล่าสุดจาก user message เพื่อส่งไป backend

- หา message ล่าสุดที่ `role === "user"`
- filter เฉพาะ `type === "text"` parts
- join ด้วย space

### `tryParseJSON(str)`

พยายาม `JSON.parse` — ถ้า fail คืน string เดิม (ไม่ throw)

### `createGoAgentAdapter(baseUrl, opts)`

สร้าง `ChatModelAdapter` ที่มี generator function `run()`:

1. เรียก `extractInput` เพื่อได้ข้อความ
2. ดึง extra headers (รองรับทั้ง static object และ async function)
3. `fetch` ไปที่ `POST /api/v1/agent/stream` พร้อม `{ input }` และ `AbortSignal`
4. อ่าน SSE stream ทีละ chunk ผ่าน `ReadableStream.getReader()`
5. แยก line ด้วย `\n` และ buffer ส่วนที่ยังไม่ครบบรรทัด
6. dispatch แต่ละ event ตาม type

---

## SSE Events ที่รองรับ

Backend ส่งมาในรูปแบบ:
```
event: <type>
data: <JSON>
```

### `content`

```json
{ "content": "Hello..." }
```

- สร้าง `TextMessagePart` ครั้งแรก จากนั้น append text ต่อเรื่อยๆ
- `textPartIndex` เก็บ index ใน `contentParts` เพื่อ update แทนที่ push ใหม่ทุกครั้ง
- `yield { content: [...contentParts] }` ทุกครั้งที่มีข้อมูลใหม่ (streaming)

### `tool_call`

```json
{
  "tool_call": {
    "id": "call_xxx",
    "name": "weather",
    "arguments": "{\"location\":\"Tokyo\"}",
    "status": "received"
  }
}
```

- สร้าง `ToolCallMessagePart` (สถานะ "กำลังทำงาน" ยังไม่มี result)
- เก็บ index ไว้ใน `toolCallIndexMap` (key = `toolCallId`)
- idempotent — ถ้า id ซ้ำ ไม่สร้างใหม่

### `tool_result`

```json
{
  "tool_call": {
    "id": "call_xxx",
    "name": "weather",
    "arguments": "...",
    "result": "{...}",
    "status": "completed"
  }
}
```

- หา part เดิมจาก `toolCallIndexMap` ด้วย id
- ถ้าไม่เจอ (missed `tool_call` event) → สร้าง part ใหม่ก่อน
- inject `result` (parse JSON ถ้าทำได้)
- ถ้า `status === "error"` → set `isError: true`
- เรียก `opts.onToolCall()` เฉพาะกรณีสำเร็จ

### `error`

```json
{ "error": "something went wrong" }
```

- เรียก `opts.onError()`

### Events ที่ไม่ handle (ไม่ทำอะไร)

- `connected` — handshake event เริ่มต้น
- `done` — signal สิ้นสุด (stream จะ close เอง)

---

## State ภายใน run loop

| ตัวแปร | ประเภท | วัตถุประสงค์ |
|---|---|---|
| `contentParts` | `ThreadAssistantMessagePart[]` | array ของ parts ที่ยีลด์ไปยัง UI |
| `toolCallIndexMap` | `Map<string, number>` | map จาก `toolCallId` → index ใน `contentParts` |
| `textPartIndex` | `number` | index ของ text part (-1 = ยังไม่สร้าง) |
| `buffer` | `string` | บรรทัดที่ยังอ่านไม่ครบจาก stream |
| `eventType` | `string` | event type ของบรรทัดปัจจุบัน รอ data line |

---

## Flow การทำงานเต็ม (มี tool call)

```
user พิมพ์ข้อความ
  → extractInput()
  → POST /api/v1/agent/stream

SSE: event: connected     → ไม่ทำอะไร
SSE: event: tool_call     → สร้าง ToolCallMessagePart (spinner ใน UI)
SSE: event: tool_result   → update ToolCallMessagePart ด้วย result
SSE: event: content       → สร้าง/append TextMessagePart (streaming text)
SSE: event: done          → stream จบ, reader.releaseLock()
```

---

## ข้อจำกัด / สิ่งที่ควรรู้

- ส่งเฉพาะ input ข้อความล่าสุด ไม่ได้ส่ง conversation history ทั้งหมด (Go backend จัดการ history เอง)
- `tryParseJSON` คืน string เป็น fallback — ถ้า backend ส่ง result ที่ไม่ใช่ JSON จะได้ string ดิบ
- `textPartIndex` ไม่ reset ระหว่าง turn → text ถูก append ตลอด (ถูกต้องสำหรับ streaming)
