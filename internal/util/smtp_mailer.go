package util

import (
	"crypto/tls"
	"io"
	"net/mail"

	"gitlab.com/comentario/comentario/internal/intf"
	"gopkg.in/gomail.v2"
)

// DefaultMailerFromName is the sender name used in emails when neither the email nor the configuration provides one
const DefaultMailerFromName = "Comentario"

// NewSMTPMailer instantiates a new Mailer capable of sending out emails using SMTP
func NewSMTPMailer(host string, port int, username, password string, emailFrom *mail.Address, insecure, useSSL, useTLS bool) intf.Mailer {
	m := &smtpMailer{
		emailFrom: emailFrom,
		dialer:    gomail.NewDialer(host, port, username, password),
	}

	// Configure encryption settings
	m.dialer.SSL = useSSL
	if useSSL || useTLS {
		m.dialer.TLSConfig = &tls.Config{ServerName: host}
		if insecure {
			m.dialer.TLSConfig.InsecureSkipVerify = true
		}
	}
	return m
}

// smtpMailer is a Mailer implementation that sends emails using the specified SMTP server
type smtpMailer struct {
	emailFrom *mail.Address
	dialer    *gomail.Dialer
}

func (m *smtpMailer) Operational() bool {
	return true
}

func (m *smtpMailer) Mail(fromName, replyTo, recipient, subject, htmlMessage string, embedFiles map[string][]byte) error {
	return m.dialer.DialAndSend(m.composeMessage(fromName, replyTo, recipient, subject, htmlMessage, embedFiles))
}

// composeMessage creates an email message ready to be sent out
func (m *smtpMailer) composeMessage(fromName, replyTo, recipient, subject, htmlMessage string, embedFiles map[string][]byte) *gomail.Message {
	msg := gomail.NewMessage()

	// Unless given a sender name, use the configured one, or the app's own if there's none
	if fromName == "" {
		if fromName = m.emailFrom.Name; fromName == "" {
			fromName = DefaultMailerFromName
		}
	}

	// Set the address and the name separately so that only the name gets encoded if it contains non-ASCII chars
	msg.SetAddressHeader("From", m.emailFrom.Address, fromName)
	msg.SetHeader("To", recipient)
	msg.SetHeader("Subject", subject)
	msg.SetBody("text/html", htmlMessage)
	if replyTo != "" {
		msg.SetHeader("Reply-To", replyTo)
	}

	// Embed files
	for name, data := range embedFiles {
		// Provide a custom data-copy routine (which simply writes out the file's data), because the default
		// implementation reads the local filesystem and we use an embedded one
		msg.Embed(name, gomail.SetCopyFunc(func(writer io.Writer) error {
			_, err := writer.Write(data)
			return err
		}))
	}
	return msg
}
