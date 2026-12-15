package util

import (
	"io"

	gmast "github.com/yuin/goldmark/v2/ast"
	"github.com/yuin/goldmark/v2/parser"
	"github.com/yuin/goldmark/v2/renderer"
	gmhtml "github.com/yuin/goldmark/v2/renderer/html"
	"github.com/yuin/goldmark/v2/text"
	gmutil "github.com/yuin/goldmark/v2/util"
)

// SpoilerClass is the CSS class assigned to the container element of a rendered spoiler block
const SpoilerClass = "comentario-spoiler"

// SpoilerBodyClass is the CSS class assigned to the content element of a rendered spoiler block
const SpoilerBodyClass = "comentario-spoiler-body"

// spoilerParserPriority is the priority of the spoiler block parser. It must be higher (= a lower number) than the one
// of the standard blockquote parser (800), which would otherwise swallow the '>' of the '>!' marker
const spoilerParserPriority = 799

//----------------------------------------------------------------------------------------------------------------------

// KindSpoiler is a NodeKind of the SpoilerBlock node
var KindSpoiler = gmast.NewNodeKind("Spoiler")

// SpoilerBlock is a block node representing a spoiler: a piece of content that is initially hidden from the reader
type SpoilerBlock struct {
	gmast.BaseBlock
}

// Dump implements Node.Dump
func (n *SpoilerBlock) Dump(_ []byte) *gmast.NodeDump {
	return gmast.NewNodeDump(n, nil)
}

// Kind implements Node.Kind
func (n *SpoilerBlock) Kind() gmast.NodeKind {
	return KindSpoiler
}

// NewSpoilerBlock returns a new SpoilerBlock node
func NewSpoilerBlock() *SpoilerBlock {
	n := &SpoilerBlock{}
	n.Init(n)
	return n
}

//----------------------------------------------------------------------------------------------------------------------

// spoilerParser is a parser.BlockParser that parses spoiler blocks, whose lines are prefixed with a '>!' marker, for
// example:
//
//	>! This is a spoiler
//	>! This is a spoiler line 2
type spoilerParser struct{}

// NewSpoilerParser returns a new BlockParser that parses spoiler blocks
func NewSpoilerParser() parser.BlockParser {
	return &spoilerParser{}
}

// process checks whether the current line starts with a spoiler marker and, if so, consumes it
func (p *spoilerParser) process(reader text.Reader) bool {
	// The line must start with a '>!' marker, indented by no more than 3 spaces
	line, _ := reader.PeekLine()
	w, pos := gmutil.IndentWidth(line, reader.LineOffset())
	if w > 3 || pos+1 >= len(line) || line[pos] != '>' || line[pos+1] != '!' {
		return false
	}

	// Consume the marker
	pos += 2
	reader.Advance(pos)

	// Consume a single whitespace char following the marker, if any
	if pos < len(line) && (line[pos] == ' ' || line[pos] == '\t') {
		padding := 0
		if line[pos] == '\t' {
			padding = gmutil.TabWidth(reader.LineOffset()) - 1
		}
		reader.AdvanceAndSetPadding(1, padding)
	}
	return true
}

func (p *spoilerParser) Trigger() []byte {
	return []byte{'>'}
}

func (p *spoilerParser) Open(_ gmast.Node, reader text.Reader, _ parser.Context) (gmast.Node, parser.State) {
	if p.process(reader) {
		return NewSpoilerBlock(), parser.HasChildren
	}
	return nil, parser.NoChildren
}

func (p *spoilerParser) Continue(_ gmast.Node, reader text.Reader, _ parser.Context) parser.State {
	if p.process(reader) {
		return parser.Continue | parser.HasChildren
	}
	return parser.Close
}

func (p *spoilerParser) Close(_ gmast.Node, _ text.Reader, _ parser.Context) {
	// Nothing to do
}

func (p *spoilerParser) CanInterruptParagraph() bool {
	return true
}

func (p *spoilerParser) CanAcceptIndentedLine() bool {
	return false
}

//----------------------------------------------------------------------------------------------------------------------

// renderSpoiler renders a SpoilerBlock node as HTML
func renderSpoiler(w io.Writer, _ []byte, _ gmast.Node, entering bool, _ renderer.Context) (gmast.WalkStatus, error) {
	s := "</div>\n</div>\n"
	if entering {
		// Outer spoiler container
		s = `<div class="` + SpoilerClass + "\">\n" +
			// Spoiler body
			`<div class="` + SpoilerBodyClass + "\">\n"
	}
	if _, err := io.WriteString(w, s); err != nil {
		return gmast.WalkStop, err
	}
	return gmast.WalkContinue, nil
}

//----------------------------------------------------------------------------------------------------------------------

// WithSpoilerParser returns a parser option that enables parsing of spoiler blocks, which hide a piece of content behind
// a spoiler, using lines prefixed with a '>!' marker, for example:
//
//	>! This is a spoiler
//	>! This is a spoiler line 2
func WithSpoilerParser() parser.Option {
	return parser.WithBlockParsers(gmutil.Prioritized(NewSpoilerParser(), spoilerParserPriority))
}

// WithSpoilerHTMLRenderer returns an HTML renderer option that enables rendering of SpoilerBlock nodes
func WithSpoilerHTMLRenderer() gmhtml.Option {
	return gmhtml.WithNodeRenderer(KindSpoiler, gmhtml.NodeRendererFunc(renderSpoiler))
}
