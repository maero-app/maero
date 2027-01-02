// 받아쓰기 엔진 도우미(koasr, tinyasr)의 공통 부분: WAV 읽기와 한 줄씩 주고받기.
//
// 앱이 도우미를 띄워 모델을 한 번 올려 두고, 표준 입력으로 WAV 경로를 한 줄씩 보낸다. 답은 표준 출력에 JSON 한 줄씩이다.
//   {"t":"ready","ms":120}                        준비됨
//   {"t":"result","ms":80,"text":"..."}           koasr
//   {"t":"result","ms":80,"pieces":[[...],...]}   tinyasr (라이브러리가 준 낱말 목록 그대로)
//   {"t":"error","message":"read"}                이 파일만 실패. 다음 파일을 계속 받는다
// 표준 입력이 닫히면(앱이 꺼지거나 죽으면) 스스로 끝난다. 네트워크와 마이크는 쓰지 않는다.
#ifndef MAERO_ENGINE_IO_H
#define MAERO_ENGINE_IO_H
#include <pthread/qos.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define RATE 16000
/** 한 번에 받는 소리의 한도(초). 앱은 맥 25초, 폰 75초까지만 보낸다 */
#define MAX_SEC 120

static inline double now_ms(void) { return clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1e6; }

static inline void put_json(const char *s) {
  putchar('"');
  for (; *s; s++) {
    unsigned char c = (unsigned char)*s;
    if (c == '"' || c == '\\') printf("\\%c", c);
    else if (c < 0x20) printf("\\u%04x", c);
    else putchar(c);
  }
  putchar('"');
}

static inline void put_error(const char *message) {
  fputs("{\"t\":\"error\",\"message\":", stdout);
  put_json(message);
  puts("}");
}

static inline uint32_t le32(const uint8_t *p) { return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }
static inline uint32_t le16(const uint8_t *p) { return (uint32_t)p[0] | (uint32_t)p[1] << 8; }

/** 16kHz 모노 16비트 WAV만 읽는다. 아니면 NULL. 부른 쪽이 free한다 */
static inline float *read_wav(const char *path, size_t *count) {
  const long limit = (long)RATE * 2 * MAX_SEC + 65536;
  FILE *f = fopen(path, "rb");
  if (!f) return NULL;
  long size = fseek(f, 0, SEEK_END) == 0 ? ftell(f) : -1;
  uint8_t *b = size >= 44 && size <= limit ? (uint8_t *)malloc((size_t)size) : NULL;
  rewind(f);
  int ok = b && fread(b, 1, (size_t)size, f) == (size_t)size && !memcmp(b, "RIFF", 4) && !memcmp(b + 8, "WAVE", 4);
  fclose(f);
  float *out = NULL;
  int fmt = 0;
  for (size_t at = 12, end = (size_t)(size > 0 ? size : 0); ok && at + 8 <= end;) {
    size_t n = le32(b + at + 4), left = end - at - 8;
    const uint8_t *d = b + at + 8;
    if (!memcmp(b + at, "fmt ", 4) && n >= 16 && left >= 16) {
      uint32_t tag = le16(d);
      fmt = (tag == 1 || tag == 0xfffe) && le16(d + 2) == 1 && le32(d + 4) == RATE && le16(d + 14) == 16;
    } else if (!memcmp(b + at, "data", 4)) {
      if (!fmt) break;
      if (n > left) n = left;
      *count = n / 2;
      out = (float *)malloc(*count * sizeof(float) + sizeof(float));
      for (size_t i = 0; out && i < *count; i++) out[i] = (float)(int16_t)le16(d + i * 2) / 32768.0f;
      break;
    }
    if (n > left) break;
    at += 8 + n + (n & 1);
  }
  free(b);
  return out;
}

/** 경로를 한 줄씩 받아 run을 부른다. run은 답 한 줄을 적는다 */
static inline int serve(void (*run)(float *pcm, size_t n)) {
  static char line[4096];
  while (fgets(line, sizeof line, stdin)) {
    size_t n = strcspn(line, "\n");
    if (line[n] != '\n') { // 너무 긴 줄: 나머지를 버린다
      int c;
      while ((c = getchar()) != EOF && c != '\n') {}
      put_error("path");
      continue;
    }
    line[n] = 0;
    size_t count = 0;
    float *pcm = read_wav(line, &count);
    if (pcm) run(pcm, count);
    else put_error("read");
    free(pcm);
  }
  return 0;
}

static inline void start_io(void) {
  setvbuf(stdout, NULL, _IOLBF, 0);
  pthread_set_qos_class_self_np(QOS_CLASS_USER_INITIATED, 0);
}
#endif
