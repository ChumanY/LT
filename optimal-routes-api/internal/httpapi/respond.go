package httpapi

import (
	"encoding/json"
	"net/http"
)

// ErrorBody es el formato uniforme de error del API.
type ErrorBody struct {
	StatusCode int    `json:"statusCode"`
	Code       string `json:"code"`
	Message    string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	// Si falla aquí, el cliente ya cortó la conexión: los headers ya se enviaron y no
	// hay forma de responder otro error, por eso se ignora a propósito.
	_ = json.NewEncoder(w).Encode(body)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, ErrorBody{StatusCode: status, Code: code, Message: message})
}
