/** 렌더러 컴포넌트를 Node에서 그릴 때: 불러오는 순간 창 객체를 읽는 모듈이 있어 다른 import보다 먼저 부른다 */
;(globalThis as any).window ??= { api: {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }
export {}
