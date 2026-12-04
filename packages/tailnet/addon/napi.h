// The few Node-API types this addon uses, declared here rather than taken from Node's headers: Node-API
// is a stable C ABI (https://nodejs.org/api/n-api.html), and these are its published shapes.
#ifndef JAIRA_TAILNET_NAPI_H
#define JAIRA_TAILNET_NAPI_H

#include <stddef.h>

typedef struct napi_env__* napi_env;
typedef struct napi_value__* napi_value;
typedef struct napi_callback_info__* napi_callback_info;
typedef struct napi_threadsafe_function__* napi_threadsafe_function;

// What a thread-safe function hands JavaScript: an event, or the end.
#define JT_LINE 0
#define JT_END 1

napi_value jt_register(napi_env env, napi_value exports);
void jt_emit(void* sink, int kind, const char* text, size_t length);
void jt_release(void* sink);

#endif
