// Command nuvio-vega is the part of the Samsung and LG Node services that a
// Vega app cannot run: Usenet playback and the web pages opened from a phone.
// scripts/prepare-vega-local.sh copies it into Nuvio Usenet Engine, whose
// packages are internal, and builds it as a static library for the shell.

//go:debug netdns=cgo
package main

/*
#include <stdlib.h>
*/
import "C"

import (
	"encoding/json"
	"unsafe"
)

// nuvio_local_call runs one operation. Data and the answer are JSON.
//
//export nuvio_local_call
func nuvio_local_call(operation, data *C.char) *C.char {
	answer, err := call(C.GoString(operation), []byte(C.GoString(data)))
	if err != nil {
		answer = map[string]any{"error": err.Error(), "code": errorCode(err)}
	}
	out, err := json.Marshal(answer)
	if err != nil {
		out = []byte(`{"error":"Invalid answer"}`)
	}
	return C.CString(string(out))
}

//export nuvio_local_free
func nuvio_local_free(text *C.char) {
	C.free(unsafe.Pointer(text))
}

// main is required by -buildmode=c-archive and never runs.
func main() {}
