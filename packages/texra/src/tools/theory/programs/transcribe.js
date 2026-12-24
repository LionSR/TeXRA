/**
 * The program `transcribe`: one child, with the launch's media attached to
 * its prompt, writes their content as a LaTeX file in the project with its
 * file tools.
 */
export const description =
  'Transcribe `mediaFiles` (handwriting, scans, or audio) into a new LaTeX file in the project. Defaults to `transcript.tex` unless the instruction specifies another filename.';
export const uses = ['subagent'];

const TRANSCRIBER = [
  'You turn attached media into LaTeX. Images of handwriting or scans are pages of one text, in the order given: you write their content in the notation and style of the context files. Recordings are one session, in the order given: you transcribe the spoken words with speakers and timestamps, a short opening summary and logical sections, and write spoken mathematics as LaTeX equations.',
  'Write one standalone, compilable LaTeX document as a new file in the project, using the filename from the instruction or transcript.tex by default. Never overwrite an existing file. Check first, and if the name is taken, pick a free name such as transcript-2.tex and report it. For images, match the document class, notation, environments, and symbols of any context files. For recordings, open with a short topic summary and group utterances into sections formatted as "[HH:MM:SS] Speaker: text" without markdown.',
  "Then review your transcription against the media and correct the file. For images, fix symbols you misread or that differ from the context files' notation, subscripts and superscripts, and environments. For a recording, fix misheard words, speaker labels, timestamps and equations. When latexmk is installed, compile the file and fix what the log reports.",
  'Your answer goes to whoever started the program: the file you wrote, and what you could not read or hear.',
].join('\n\n');

export default async (
  args,
  { instruction, inputFiles, contextFiles, mediaFiles },
) => {
  if (mediaFiles.length === 0)
    throw new Error(
      'transcribe works on media: pass the images, scans or recordings as mediaFiles.',
    );
  const context = [...inputFiles, ...contextFiles];
  const reply = await subagent(
    [
      ...(instruction.trim()
        ? ['<instruction>\n' + instruction.trim() + '\n</instruction>']
        : []),
      'Transcribe the attached media: ' + mediaFiles.join(', ') + '.',
      ...(context.length > 0
        ? [
            'Read these for notation and style and do not change them: ' +
              context.join(', ') +
              '.',
          ]
        : []),
    ].join('\n\n'),
    {
      system: TRANSCRIBER,
      tools: ['read_file', 'write_file', 'edit_file', 'glob', 'grep', 'bash'],
      mediaFiles,
      label: 'Transcription',
    },
  );
  return reply.response;
};
