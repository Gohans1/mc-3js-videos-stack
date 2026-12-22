# The AI-reference loop: let an image model show what "real" looks like

Use an image model as an art director, not as a renderer:

In this repo it is optional: for a frame that looks CG when you cannot name why.

1. `bun run render poster --at <s>` writes renders/poster_<s>s.png: the frame without the draft's time strip.
2. Have `agy` repaint it in one call (film.md, AI images). Its `generate_image` tool reads a local file, so give the
   picture's absolute path, with this prompt:
   *"Turn Image 1 (a real-time 3D render) into a real photograph: an ultra-photorealistic live-action film still … Keep
   exactly the same composition, camera position, horizon line and placement of every element … Replace the CG look with
   real materials, real atmosphere and real optics … Shot on ARRI Alexa 65, Kodak Vision3 500T, fine organic film
   grain … Drop any caption; add no new objects. Aspect ratio 9:16."*
   Describe the frame's content in the prompt and give the film's aspect as a ratio. End it with the exact path to save to,
   `<film folder>/references/agy/repaint_<s>s.png`.
3. Put the render beside the repaint and **list the differences**, then implement them in the scene. On *Last Autumn on
   Earth* this produced the whole v3.7 round:
   - one sepia over everything → warm light, cool shadows, blue-grey sky, deeper blacks;
   - pale cardboard mountains → rocky ranges with aerial perspective and snow on the peaks;
   - cut-out clouds → lit tops, dark grey-blue bellies, merged masses;
   - floating vehicle → a crisp cast shadow;
   - clean metal → rust bleeds from rivets and seams;
   - empty plain → scrub bushes everywhere.
4. `agy` also serves **design choices**: several versions of a character or vehicle as stills, the creator picks one, you
   match it in geometry.
