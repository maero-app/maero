// KoASR-Nano 받아쓰기 도우미: koasr <모델.gguf> [clean|verbatim]   (주고받는 법은 engine_io.h)
//
// transcribe.cpp로 돌린다 (Apple Silicon은 Metal). 이 모델 계열은 transcribe.cpp가 용어 힌트를 받지 않아 넣지 않는다.
#include "engine_io.h"
#include "transcribe.h"

static transcribe_session *session;
static transcribe_run_params params;

static void quiet(transcribe_log_level level, const char *message, void *) {
  if (level == TRANSCRIBE_LOG_LEVEL_ERROR) fputs(message, stderr);
}

static void run(float *pcm, size_t n) {
  double t = now_ms();
  transcribe_status st = transcribe_run(session, pcm, (int)n, &params);
  // 너무 긴 답은 잘린 데까지 쓴다 (말을 버리지 않는다)
  if (st != TRANSCRIBE_OK && st != TRANSCRIBE_ERR_OUTPUT_TRUNCATED) {
    put_error(transcribe_status_string(st));
    return;
  }
  const char *text = transcribe_full_text(session);
  fputs("{\"t\":\"result\",\"text\":", stdout);
  put_json(text ? text : "");
  printf(",\"ms\":%.0f}\n", now_ms() - t);
}

int main(int argc, char **argv) {
  start_io();
  if (argc < 2) return 2;
  transcribe_log_set(quiet, nullptr);
  double t = now_ms();
  transcribe_status st = transcribe_open(argv[1], nullptr, nullptr, &session);
  if (st != TRANSCRIBE_OK) {
    put_error(transcribe_status_string(st));
    return 1;
  }
  transcribe_run_params_init(&params);
  params.language = "ko";
  params.transcript_style = argc > 2 && !strcmp(argv[2], "verbatim") ? TRANSCRIBE_TRANSCRIPT_STYLE_VERBATIM : TRANSCRIBE_TRANSCRIPT_STYLE_CLEAN;
  // 첫 계산은 Metal 준비로 느리다. 말을 기다리는 동안 미리 한다
  static float silence[RATE];
  transcribe_run(session, silence, RATE, &params);
  printf("{\"t\":\"ready\",\"ms\":%.0f,\"backend\":", now_ms() - t);
  put_json(transcribe_model_backend(transcribe_get_model(session)));
  puts("}");
  int code = serve(run);
  transcribe_close(session);
  return code;
}
