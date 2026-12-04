// The Node-API side of jaira-tailnet.node (addon.go): three functions for JavaScript, and the way back.
//
// Node-API's functions are found in the process that loads the addon, by name, when it is loaded: Node's
// executable and Electron's both export them, so nothing is linked against either (as node-gyp's
// delay-load hook does on Windows, and `-undefined dynamic_lookup` elsewhere).
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "napi.h"
#include "_cgo_export.h"

#ifdef _WIN32
#include <windows.h>
static void* host_symbol(const char* name) { return (void*)GetProcAddress(GetModuleHandleW(NULL), name); }
#else
#include <dlfcn.h>
static void* host_symbol(const char* name) { return dlsym(RTLD_DEFAULT, name); }
#endif

typedef int napi_status;
typedef napi_value (*napi_callback)(napi_env env, napi_callback_info info);
typedef void (*napi_finalize)(napi_env env, void* data, void* hint);
typedef void (*napi_threadsafe_function_call_js)(napi_env env, napi_value js_callback, void* context, void* data);

static napi_status (*p_get_cb_info)(napi_env, napi_callback_info, size_t*, napi_value*, napi_value*, void**);
static napi_status (*p_get_value_string_utf8)(napi_env, napi_value, char*, size_t, size_t*);
static napi_status (*p_get_value_int32)(napi_env, napi_value, int32_t*);
static napi_status (*p_create_int32)(napi_env, int32_t, napi_value*);
static napi_status (*p_create_string_utf8)(napi_env, const char*, size_t, napi_value*);
static napi_status (*p_get_undefined)(napi_env, napi_value*);
static napi_status (*p_call_function)(napi_env, napi_value, napi_value, size_t, const napi_value*, napi_value*);
static napi_status (*p_create_function)(napi_env, const char*, size_t, napi_callback, void*, napi_value*);
static napi_status (*p_set_named_property)(napi_env, napi_value, const char*, napi_value);
static napi_status (*p_throw_error)(napi_env, const char*, const char*);
static napi_status (*p_create_threadsafe_function)(napi_env, napi_value, napi_value, napi_value, size_t, size_t, void*, napi_finalize, void*, napi_threadsafe_function_call_js, napi_threadsafe_function*);
static napi_status (*p_call_threadsafe_function)(napi_threadsafe_function, void*, int);
static napi_status (*p_release_threadsafe_function)(napi_threadsafe_function, int);
static napi_status (*p_unref_threadsafe_function)(napi_env, napi_threadsafe_function);

#define NAPI_OK 0
#define NAPI_AUTO_LENGTH ((size_t)-1)
#define TSFN_NONBLOCKING 0
#define TSFN_RELEASE 0

static int found(void) {
#define FIND(field, name) if ((*(void**)&field = host_symbol(name)) == NULL) return 0
  FIND(p_get_cb_info, "napi_get_cb_info");
  FIND(p_get_value_string_utf8, "napi_get_value_string_utf8");
  FIND(p_get_value_int32, "napi_get_value_int32");
  FIND(p_create_int32, "napi_create_int32");
  FIND(p_create_string_utf8, "napi_create_string_utf8");
  FIND(p_get_undefined, "napi_get_undefined");
  FIND(p_call_function, "napi_call_function");
  FIND(p_create_function, "napi_create_function");
  FIND(p_set_named_property, "napi_set_named_property");
  FIND(p_throw_error, "napi_throw_error");
  FIND(p_create_threadsafe_function, "napi_create_threadsafe_function");
  FIND(p_call_threadsafe_function, "napi_call_threadsafe_function");
  FIND(p_release_threadsafe_function, "napi_release_threadsafe_function");
  FIND(p_unref_threadsafe_function, "napi_unref_threadsafe_function");
#undef FIND
  return 1;
}

/** A JavaScript string argument as a C string, or NULL (with an error thrown) when it is not one. */
static char* string_arg(napi_env env, napi_value value, const char* what) {
  size_t length = 0;
  if (p_get_value_string_utf8(env, value, NULL, 0, &length) != NAPI_OK) {
    p_throw_error(env, NULL, what);
    return NULL;
  }
  char* text = malloc(length + 1);
  if (text == NULL || p_get_value_string_utf8(env, value, text, length + 1, &length) != NAPI_OK) {
    free(text);
    p_throw_error(env, NULL, what);
    return NULL;
  }
  return text;
}

typedef struct {
  int kind;
  size_t length;
  char text[];
} message;

/** On JavaScript's thread: hand one message to the function `open` was given, as (kind, text). */
static void deliver(napi_env env, napi_value callback, void* context, void* data) {
  message* m = data;
  if (env != NULL && callback != NULL) {
    napi_value undefined, args[2];
    p_get_undefined(env, &undefined);
    p_create_string_utf8(env, m->kind == JT_END ? "end" : "line", NAPI_AUTO_LENGTH, &args[0]);
    p_create_string_utf8(env, m->text, m->length, &args[1]);
    p_call_function(env, undefined, callback, 2, args, NULL);
  }
  free(m);
}

void jt_emit(void* sink, int kind, const char* text, size_t length) {
  message* m = malloc(sizeof(message) + length + 1);
  if (m == NULL) return;
  m->kind = kind;
  m->length = length;
  memcpy(m->text, text, length);
  m->text[length] = 0;
  // Fails only while the environment closes, when nothing is left to hear it.
  if (p_call_threadsafe_function((napi_threadsafe_function)sink, m, TSFN_NONBLOCKING) != NAPI_OK) free(m);
}

void jt_release(void* sink) { p_release_threadsafe_function((napi_threadsafe_function)sink, TSFN_RELEASE); }

/** open(dir, hostname, target, hear(kind, text)) → id */
static napi_value js_open(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4];
  if (p_get_cb_info(env, info, &argc, argv, NULL, NULL) != NAPI_OK || argc < 4) {
    p_throw_error(env, NULL, "open(dir, hostname, target, hear)");
    return NULL;
  }
  char* dir = string_arg(env, argv[0], "open: dir must be a string");
  char* hostname = dir == NULL ? NULL : string_arg(env, argv[1], "open: hostname must be a string");
  char* target = hostname == NULL ? NULL : string_arg(env, argv[2], "open: target must be a string");
  napi_value result = NULL;
  if (target != NULL) {
    napi_value name;
    napi_threadsafe_function sink;
    p_create_string_utf8(env, "jaira-tailnet", NAPI_AUTO_LENGTH, &name);
    if (p_create_threadsafe_function(env, argv[3], NULL, name, 0, 1, NULL, NULL, NULL, deliver, &sink) != NAPI_OK) {
      p_throw_error(env, NULL, "open: hear must be a function");
    } else {
      // The engine's life is its own: a node on the tailnet does not keep it from ending.
      p_unref_threadsafe_function(env, sink);
      p_create_int32(env, jtOpen(dir, hostname, target, sink), &result);
    }
  }
  free(dir);
  free(hostname);
  free(target);
  return result;
}

/** send(id, line) */
static napi_value js_send(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  int32_t id;
  if (p_get_cb_info(env, info, &argc, argv, NULL, NULL) != NAPI_OK || argc < 2 || p_get_value_int32(env, argv[0], &id) != NAPI_OK) {
    p_throw_error(env, NULL, "send(id, line)");
    return NULL;
  }
  char* line = string_arg(env, argv[1], "send: line must be a string");
  if (line == NULL) return NULL;
  jtSend(id, line);
  free(line);
  return NULL;
}

/** close(id) */
static napi_value js_close(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  int32_t id;
  if (p_get_cb_info(env, info, &argc, argv, NULL, NULL) != NAPI_OK || argc < 1 || p_get_value_int32(env, argv[0], &id) != NAPI_OK) {
    p_throw_error(env, NULL, "close(id)");
    return NULL;
  }
  jtClose(id);
  return NULL;
}

napi_value jt_register(napi_env env, napi_value exports) {
  // Without Node-API in this process (not Node, not Electron) there is nothing to register with, and no
  // way to say so: Node reports a module that registered nothing.
  if (!found()) return NULL;
  struct {
    const char* name;
    napi_callback fn;
  } functions[] = {{"open", js_open}, {"send", js_send}, {"close", js_close}};
  for (size_t i = 0; i < sizeof(functions) / sizeof(functions[0]); i++) {
    napi_value fn;
    if (p_create_function(env, functions[i].name, NAPI_AUTO_LENGTH, functions[i].fn, NULL, &fn) != NAPI_OK) return NULL;
    p_set_named_property(env, exports, functions[i].name, fn);
  }
  return exports;
}
