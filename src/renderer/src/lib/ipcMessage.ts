/** IPC로 온 오류에서 Electron이 붙인 머리말을 뗀 문구 */
export const ipcMessage = (e: unknown): string => String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
