// TinyASR 한국어 받아쓰기 도우미: tinyasr <ko.tzf> <silero_vad.onnx>   (주고받는 법은 engine_io.h)
//
// 파일 방식만 쓴다. 언어 감지(tinylid), 문맥 힌트(set_context), 실시간 세션은 부르지 않는다.
#include "engine_io.h"
#include "tinyasr.h"

static tinyasr_models *models;

/** 값이 정확히 0인 구간(음소거, 소음 제거)이 있으면 모델이 짧은 말을 자주 틀린다. 진폭 0.001의 흰 잡음을 깐다. 씨앗이 같아 같은 소리는 늘 같은 글이 된다 */
static void add_floor(float *x, size_t n) {
  uint32_t s = 0x9e3779b9u;
  for (size_t i = 0; i < n; i++) {
    s ^= s << 13;
    s ^= s >> 17;
    s ^= s << 5;
    x[i] += 0.001f * ((float)(s >> 8) / 8388608.0f - 1.0f);
  }
}

static void run(float *pcm, size_t n) {
  double t = now_ms();
  char err[256] = "";
  tinyasr_file *f = tinyasr_file_new(models, "ko", 0, err, sizeof err);
  if (!f) {
    put_error(err);
    return;
  }
  add_floor(pcm, n);
  tinyasr_file_push(f, pcm, n);
  tinyasr_file_finish(f);
  fputs("{\"t\":\"result\",\"pieces\":[", stdout);
  const char *words;
  for (int i = 0; (words = tinyasr_file_next(f)); i++) printf("%s%s", i ? "," : "", words);
  printf("],\"ms\":%.0f}\n", now_ms() - t);
  tinyasr_file_free(f);
}

int main(int argc, char **argv) {
  start_io();
  if (argc != 3) return 2;
  double t = now_ms();
  char err[256] = "";
  models = tinyasr_load_file(argv[1], argv[2], err, sizeof err);
  if (!models) {
    put_error(err);
    return 1;
  }
  tinyasr_set_threads(models, 2);
  printf("{\"t\":\"ready\",\"ms\":%.0f}\n", now_ms() - t);
  int code = serve(run);
  tinyasr_free(models);
  return code;
}
