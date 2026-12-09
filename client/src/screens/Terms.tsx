/**
 * Terms of use for authors and listeners. Plain text on purpose: short enough to read, and
 * linked from sign-up (authors must accept it) and from the walk list.
 */
export function Terms({ onBack }: { onBack: () => void }) {
  return (
    <div className="screen screen--picker terms">
      <div className="brand">
        <h1>Terms of use</h1>
        <p>AudioWorld — closed beta</p>
      </div>

      <section className="terms__body">
        <h2>The service</h2>
        <p>
          AudioWorld lets authors build location-based audio walks and lets anyone listen to the
          published ones. It is run as a small, non-commercial beta. It can change, pause or end at any
          time, and comes without any guarantee that it works or that content is kept.
        </p>

        <h2>Your account</h2>
        <p>
          Accounts are by invitation. Keep your password to yourself; you are responsible for what is
          done with your account. Your username is public: your walks are shared at
          audioworld.bjarby.com/<i>username</i>/<i>walk</i>.
        </p>

        <h2>What you publish</h2>
        <ul>
          <li>
            You may only upload or generate content you have the right to use — your own recordings,
            licensed or freely licensed material. No copyrighted music or recordings without permission.
          </li>
          <li>
            No illegal content, hate, harassment, or content that exposes other people&apos;s personal
            information. Don&apos;t lead listeners onto private land or into dangerous places.
          </li>
          <li>
            You keep the rights to your content. By publishing a walk you let us store it and play it to
            anyone who opens it.
          </li>
          <li>
            We may unpublish walks, remove content or suspend accounts that break these terms or that
            we receive a credible complaint about.
          </li>
        </ul>

        <h2>Your own AI keys</h2>
        <p>
          AI features (voices, sound effects, the assistant, images) run on your own ElevenLabs and
          OpenRouter API keys, and their costs are yours. Keys are stored encrypted, only used for the
          requests you make, and never shown again after you save them. You can delete them at any time.
          Each account has a storage limit for uploaded and generated files.
        </p>

        <h2>Listeners</h2>
        <p>
          Walking with headphones in traffic needs attention: keep your eyes on the street and follow
          traffic rules. Listening uses your phone&apos;s location only in the browser, to play the sound
          around you; we keep only anonymous, aggregate visit counts.
        </p>

        <h2>Your data</h2>
        <p>
          For an account we store your email address, a hashed password, your username and your content.
          We don&apos;t sell or share it. You can delete your account and everything in it yourself, under Account in the editor.
        </p>

        <h2>Contact</h2>
        <p>
          Questions, complaints about a walk, copyright notices or requests about your data:{' '}
          <a href="mailto:audioworld@bjarby.com">audioworld@bjarby.com</a>. To report a specific walk you
          can also use <i>Report this walk</i> at the bottom of its start screen.
        </p>
        <p className="terms__updated">Last updated 9 December 2026.</p>
      </section>

      <button type="button" className="btn-test" onClick={onBack}>
        ← Back to the walks
      </button>
    </div>
  );
}
