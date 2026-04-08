# use-go-agent-runtime — Test Suite

## สิ่งที่ทำไป

### 1. แก้ไข `lib/use-go-agent-runtime.ts`

- **Export `createGoAgentAdapter`** — เปลี่ยนจาก `function` เป็น `export function` เพื่อให้ test import ได้โดยตรงโดยไม่ต้องใช้ React hooks
- **`RefObject` แทน `MutableRefObject`** — `MutableRefObject` deprecated ใน React 19
- **ส่ง `thread_id`** ผ่าน `options.unstable_threadId` ใน request body
- **`thinking` events → `ReasoningMessagePart`** — สะสมเป็น `{ type: "reasoning", text }` content part
- **`tool_progress`** — อัพเดท `args._progress` บน tool-call part ที่มีอยู่
- **`AbortError`** — จับแยกออกมา return เงียบๆ ไม่ throw
- **`response.body` null guard** — ตรวจสอบก่อน `.getReader()`

### 2. สร้าง `vitest.config.ts`

```ts
import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, ".") },
  },
  test: {
    globals: true,
    environment: "node",
  },
});
```

### 3. เพิ่ม scripts ใน `package.json`

```json
"test": "vitest run",
"test:watch": "vitest"
```

---

## Test Coverage (28 tests)

| กลุ่ม | จำนวน | สิ่งที่ทดสอบ |
|---|---|---|
| content events | 2 | streaming ต่อเนื่อง, empty content |
| thinking events | 3 | ReasoningMessagePart, fallback `data.content`, interleave กับ text |
| tool_call events | 3 | สร้าง part, fallback id, idempotent |
| tool_progress events | 2 | อัพเดท `_progress`, unknown id |
| tool_result events | 3 | อัพเดท result, สร้าง part ย้อนหลัง, error status |
| error events | 1 | `onError` callback |
| full flow | 1 | thinking→tool→result→content ครบวงจร |
| fetch request | 5 | URL, thread_id, headers static/async |
| error handling | 4 | non-ok response, null body, AbortError, malformed JSON |
| edge cases | 4 | no messages, split chunks, multiple tools, invalid JSON |

---

## วิธี Run Test

```bash
# รันครั้งเดียว (CI)
cd frontend
npm test

# หรือ
npx vitest run

# Watch mode (ระหว่าง develop)
npm run test:watch

# ดู coverage
npx vitest run --coverage
```
