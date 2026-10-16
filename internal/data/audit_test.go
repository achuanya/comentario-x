package data

import (
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"
	"testing"
)

func TestAuditDetailsOf(t *testing.T) {
	type widget struct {
		Colour string `json:"colour"`
	}
	tests := []struct {
		name    string
		v       any
		want    AuditDetails
		wantErr bool
	}{
		{"nil           ", nil, nil, false},
		{"nil pointer   ", (*widget)(nil), nil, false},
		{"map           ", map[string]any{"n": 1}, AuditDetails{"n": 1.0}, false},
		{"struct        ", widget{"red"}, AuditDetails{"colour": "red"}, false},
		{"array         ", []int{1, 2}, nil, true},
		{"string        ", "red", nil, true},
		{"unmarshallable", map[string]any{"f": func() {}}, nil, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := AuditDetailsOf(tt.v)
			if (err != nil) != tt.wantErr {
				t.Fatalf("AuditDetailsOf() error = %v, wantErr %v", err, tt.wantErr)
			}
			if !maps.Equal(got, tt.want) {
				t.Errorf("AuditDetailsOf() = %#v, want %#v", got, tt.want)
			}
		})
	}
}

func TestAuditEntry_ParsedDetails(t *testing.T) {
	tests := []struct {
		name string
		s    string
		want AuditDetails
	}{
		{"object ", `{"n":1,"s":"x"}`, AuditDetails{"n": json.Number("1"), "s": "x"}},
		{"large  ", `{"n":1000000,"f":0.5}`, AuditDetails{"n": json.Number("1000000"), "f": json.Number("0.5")}},
		{"empty  ", `{}`, nil},
		{"blank  ", ``, nil},
		{"array  ", `[1]`, nil},
		{"invalid", `{`, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := (&AuditEntry{Details: tt.s}).ParsedDetails(); !maps.Equal(got, tt.want) || (got == nil) != (tt.want == nil) {
				t.Errorf("ParsedDetails() = %#v, want %#v", got, tt.want)
			}
		})
	}
}

func TestAuditDetails_Marshal(t *testing.T) {
	tests := []struct {
		name    string
		d       AuditDetails
		want    string
		wantErr bool
	}{
		{"nil           ", nil, `{}`, false},
		{"empty         ", AuditDetails{}, `{}`, false},
		{"HTML unescaped", AuditDetails{"a": "<b>&"}, `{"a":"<b>&"}`, false},
		{"unmarshallable", AuditDetails{"f": func() {}}, "", true},
		{"NUL replaced  ", AuditDetails{"k\x00": []any{"a\x00b", map[string]any{"n": 1, "s": "\x00"}}}, "{\"k\uFFFD\":[\"a\uFFFDb\",{\"n\":1,\"s\":\"\uFFFD\"}]}", false},
		// Parsed back to replace the NUL, a struct has its keys sorted, which jsonb does to every object anyway
		{"NUL in struct ", AuditDetails{"c": AuditChanges{{Key: "name", Old: "x\x00", New: "y"}}}, "{\"c\":[{\"key\":\"name\",\"new\":\"y\",\"old\":\"x\uFFFD\"}]}", false},
		{"escaped, kept ", AuditDetails{"a": `\u0000`}, `{"a":"\\u0000"}`, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := tt.d.Marshal()
			if (err != nil) != tt.wantErr {
				t.Fatalf("Marshal() error = %v, wantErr %v", err, tt.wantErr)
			}
			if got != tt.want {
				t.Errorf("Marshal() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestAuditDetails_MarshalFit(t *testing.T) {
	// Details too long have their strings cut down until they fit, keeping numbers as they are; with too many values to
	// cut down, only the mark is left
	long := strings.Repeat("<é>", MaxAuditDetailsLength/4)
	many := AuditDetails{}
	for i := range MaxAuditDetailsLength / 8 {
		many[fmt.Sprintf("key%06d", i)] = "value"
	}
	tests := []struct {
		name    string
		details AuditDetails
		want    func(m map[string]any) bool
	}{
		{
			"fits as it is",
			AuditDetails{"a": "<b>"},
			func(m map[string]any) bool { return m["a"] == "<b>" && m["truncated"] == nil },
		},
		{
			"long values",
			AuditDetails{"changes": AuditChanges{}.Add("x", long, long+"!"), "n": 2000000},
			func(m map[string]any) bool {
				c := m["changes"].([]any)[0].(map[string]any)
				return m["truncated"] == true &&
					m["n"] == json.Number("2000000") &&
					len(c["old"].(string)) <= 1024 &&
					strings.HasPrefix(c["new"].(string), "<é><é>") &&
					strings.HasSuffix(c["new"].(string), "…")
			},
		},
		{
			"too many keys",
			many,
			func(m map[string]any) bool { return len(m) == 1 && m["truncated"] == true },
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s, err := tt.details.MarshalFit(MaxAuditDetailsLength)
			if err != nil {
				t.Fatalf("MarshalFit() error = %v", err)
			}
			if len(s) > MaxAuditDetailsLength {
				t.Errorf("MarshalFit() is %d bytes long, want at most %d", len(s), MaxAuditDetailsLength)
			}
			dec := json.NewDecoder(strings.NewReader(s))
			dec.UseNumber()
			var m map[string]any
			if err := dec.Decode(&m); err != nil {
				t.Fatalf("MarshalFit() isn't a JSON object: %v", err)
			}
			if !tt.want(m) {
				t.Errorf("MarshalFit() = %.300s", s)
			}
		})
	}
}

func TestAuditChanges(t *testing.T) {
	cc := AuditChanges{}.
		Add("same", "a", "a").
		Add("name", "Old", "New").
		Add("flag", false, true).
		AddSecret("password", true).
		AddSecret("unchangedSecret", false)
	b, err := json.Marshal(cc.Details())
	if err != nil {
		t.Fatalf("json.Marshal() error = %v", err)
	}
	want := `{"changes":[{"key":"name","old":"Old","new":"New"},{"key":"flag","old":false,"new":true},{"key":"password"}]}`
	if string(b) != want {
		t.Errorf("Details() = %s, want %s", b, want)
	}

	// No changes, no details
	if d := (AuditChanges{}).Add("same", 1, 1).Details(); d != nil {
		t.Errorf("Details() = %v, want nil", d)
	}
}

func TestAuditChanges_Add_types(t *testing.T) {
	// Any comparable type will do, a named one included, keeping its value
	type role string
	cc := AuditChanges{}.
		Add("sameRole", role("owner"), role("owner")).
		Add("role", role("owner"), role("moderator")).
		Add("sameCount", int64(1), int64(1)).
		Add("count", int64(1), int64(2))
	want := AuditChanges{
		{Key: "role", Old: role("owner"), New: role("moderator")},
		{Key: "count", Old: int64(1), New: int64(2)}}
	if !slices.Equal(cc, want) {
		t.Errorf("Add() = %v, want %v", cc, want)
	}
}

func TestAuditDetails_ScrubChanges(t *testing.T) {
	tests := []struct {
		name    string
		details string
		keys    []string
		want    string
		wantOK  bool
	}{
		{"no details", `{}`, []string{"email"}, `{}`, false},
		{"no changes", `{"count":1000000}`, []string{"email"}, `{"count":1000000}`, false},
		{"other fields", `{"changes":[{"key":"flag","old":false,"new":true}]}`, []string{"email"}, `{"changes":[{"key":"flag","new":true,"old":false}]}`, false},
		{"secret already", `{"changes":[{"key":"email"}]}`, []string{"email"}, `{"changes":[{"key":"email"}]}`, false},
		{"one only side", `{"changes":[{"key":"name","new":"Bo"}]}`, []string{"name"}, `{"changes":[{"key":"name"}]}`, true},
		{
			"mixed",
			`{"changes":[{"key":"email","old":"a@x","new":"b@x"},{"key":"n","old":1,"new":2},{"key":"name","old":"A","new":"B"}],"forced":true}`,
			[]string{"email", "name"},
			`{"changes":[{"key":"email"},{"key":"n","new":2,"old":1},{"key":"name"}],"forced":true}`,
			true,
		},
		{"malformed changes", `{"changes":[1,"x",{"old":"a"}]}`, []string{"email"}, `{"changes":[1,"x",{"old":"a"}]}`, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			d := (&AuditEntry{Details: tt.details}).ParsedDetails()
			if got := d.ScrubChanges(tt.keys...); got != tt.wantOK {
				t.Errorf("ScrubChanges() = %v, want %v", got, tt.wantOK)
			}
			if s, err := d.Marshal(); err != nil {
				t.Fatalf("Marshal() error = %v", err)
			} else if s != tt.want {
				t.Errorf("details = %s, want %s", s, tt.want)
			}
		})
	}
}
