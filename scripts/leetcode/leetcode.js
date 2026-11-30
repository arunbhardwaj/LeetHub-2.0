import { LeetCodeV1, LeetCodeV2 } from './versions.js';
import setupManualSubmitBtn from './submitBtn.js';
import {
  debounce,
  DIFFICULTY,
  getBrowser,
  getDifficulty,
  isEmptyObject,
  LeetHubError,
  mergeStats,
} from './util.js';
import { appendProblemToReadme, sortTopicsInReadme } from './readmeTopics.js';

/* Commit messages */
const readmeMsg = 'Create README - LeetHub';
const discussionMsg = 'Prepend discussion post - LeetHub';
const defaultRepoReadme =
  'A collection of LeetCode questions to ace the coding interview! - Created using [LeetHub v2](https://github.com/arunbhardwaj/LeetHub-2.0)';
const readmeFilename = 'README.md';
const statsFilename = 'stats.json';

// problem types
const NORMAL_PROBLEM = 0;
const EXPLORE_SECTION_PROBLEM = 1;

const api = getBrowser();

/**
 * Constructs a file path by appending the given filename to the problem directory.
 * If no filename is provided, it returns the problem name as the path.
 *
 * @param {string} problem - The base problem directory or the entire file path if no filename is provided.
 * @param {string} [filename] - Optional parameter for the filename to be appended to the problem directory.
 * @returns {string} - Returns a string representing the complete file path, either with or without the appended filename.
 */
const getPath = (problem, filename) => {
  return filename ? `${problem}/${filename}` : problem;
};

// https://web.archive.org/web/20190623091645/https://monsur.hossa.in/2012/07/20/utf-8-in-javascript.html
// In order to preserve mutation of the data, we have to encode it, which is usually done in base64.
// But btoa only accepts ASCII 7 bit chars (0-127) while Javascript uses 16-bit minimum chars (0-65535).
// EncodeURIComponent converts the Unicode Points UTF-8 bits to hex UTF-8.
// Unescape converts percent-encoded hex values into regular ASCII (optional; it shrinks string size).
// btoa converts ASCII to base64.
/** Decodes a base64 encoded string into UTF-8 format using URI encoding.*/
const decode = data => decodeURIComponent(escape(atob(data)));
/** Encodes a given string into base64 format.*/
const encode = data => btoa(unescape(encodeURIComponent(data)));

/**
 * Uploads content to a specified GitHub repository and updates local stats with the sha of the updated file.
 * @async
 * @param {string} token - The authentication token used to authorize the request.
 * @param {string} hook - The owner and repository name in the format 'owner/repo'.
 * @param {string} content - The content to be uploaded, typically a string encoded in base64.
 * @param {string} problem - The problem slug, which is a combination of problem ID and name, and acts as a folder.
 * @param {string} filename - The name of the file, typically the problem slug + file extension.
 * @param {string} sha - The SHA of the existing file.
 * @param {string} message - A commit message describing the change.
 * @param {string} [difficulty] - The difficulty level of the problem.
 *
 * @returns {Promise<string>} - A promise that resolves with the new SHA of the content after successful upload.
 *
 * @throws {LeetHubError} - Throws an error if the response is not OK (e.g., HTTP status code is not `200-299`).
 */
const upload = async (token, hook, content, problem, filename, sha, message) => {
  const path = getPath(problem, filename);
  const URL = `https://api.github.com/repos/${hook}/contents/${path}`;

  let data = {
    message,
    content,
    sha,
  };

  let options = {
    method: 'PUT',
    headers: {
      Authorization: `token ${token}`,
      Accept: 'application/vnd.github.v3+json',
    },
    body: JSON.stringify(data),
  };

  const res = await fetch(URL, options);
  if (!res.ok) {
    throw new LeetHubError(res.status, { cause: res });
  }
  console.log('[LeetHubv2]', `Successfully committed ${getPath(problem, filename)} to github`);

  const body = await res.json();
  //TODO: Think, should we be setting stats state here?
  const stats = await getAndInitializeStats(problem);
  stats.shas[problem][filename] = body.content.sha;
  api.storage.local.set({ stats });

  return body.content.sha;
};

// Returns stats object. If it didn't exist, initializes stats with default difficulty values and initializes the sha object for problem
const getAndInitializeStats = problem => {
  return api.storage.local.get('stats').then(({ stats }) => {
    if (stats == null || isEmptyObject(stats)) {
      stats = {};
      stats.shas = {};
      stats.solved = 0;
      stats.easy = 0;
      stats.medium = 0;
      stats.hard = 0;
    }

    if (stats.shas[problem] == null) {
      stats.shas[problem] = {};
    }

    return stats;
  });
};

const isCompleted = problemName => {
  return api.storage.local.get('stats').then(data => {
    if (data?.stats?.shas?.[problemName] == null) return false;

    for (let file of Object.keys(data?.stats?.shas?.[problemName])) {
      if (file.includes(problemName)) return true;
    }

    return false;
  });
};

/* Discussion posts prepended at top of README */
/* Future implementations may require appending to bottom of file */
const updateReadmeWithDiscussionPost = async (
  addition,
  directory,
  filename,
  commitMsg,
  shouldPreprendDiscussionPosts
) => {
  let responseSHA;
  const { leethub_token, leethub_hook } = await api.storage.local.get([
    'leethub_token',
    'leethub_hook',
  ]);

  return getGitHubFile(leethub_token, leethub_hook, directory, filename)
    .then(resp => resp.json())
    .then(data => {
      responseSHA = data.sha;
      return decode(data.content);
    })
    .then(existingContent =>
      shouldPreprendDiscussionPosts ? encode(addition + existingContent) : encode(existingContent)
    )
    .then(newContent =>
      upload(leethub_token, leethub_hook, newContent, directory, filename, responseSHA, commitMsg)
    );
};

/** Returns GitHub data for the file specified by `${directory}/${filename}` path
 * @async
 * @function getGitHubFile
 * @param {string} token - The personal access token for authentication with GitHub.
 * @param {string} hook - The owner and repository name in the format "owner/repository".
 * @param {string} directory - The directory within the repository where the file is located.
 * @param {string} filename - The name of the file to be fetched.
 * @returns {Promise<Response>} A promise that resolves with the response from the GitHub API request.
 * @throws {Error} Throws an error if the response is not OK (e.g., HTTP status code is not 200-299).
 */
async function getGitHubFile(token, hook, directory, filename) {
  const path = getPath(directory, filename);
  const URL = `https://api.github.com/repos/${hook}/contents/${path}`;

  let options = {
    method: 'GET',
    headers: {
      Authorization: `token ${token}`,
      Accept: 'application/vnd.github.v3+json',
    },
  };

  const res = await fetch(URL, options);
  if (!res.ok) {
    throw new Error(res.status);
  }

  return res;
}

/* Discussion Link - When a user makes a new post, the link is prepended to the README for that problem.*/
document.addEventListener('click', event => {
  const element = event.target;
  const oldPath = window.location.pathname;

  /* Act on Post button click */
  /* Complex since "New" button shares many of the same properties as "Post button */
  if (
    element &&
    (element.classList.contains('icon__3Su4') ||
      element.parentElement?.classList.contains('icon__3Su4') ||
      element.parentElement?.classList.contains('btn-content-container__214G') ||
      element.parentElement?.classList.contains('header-right__2UzF'))
  ) {
    setTimeout(function () {
      /* Only post if post button was clicked and url changed */
      if (
        oldPath !== window.location.pathname &&
        oldPath === window.location.pathname.substring(0, oldPath.length) &&
        !Number.isNaN(window.location.pathname.charAt(oldPath.length))
      ) {
        const date = new Date();
        const currentDate = `${date.getDate()}/${date.getMonth()}/${date.getFullYear()} at ${date.getHours()}:${date.getMinutes()}`;
        const addition = `[Discussion Post (created on ${currentDate})](${window.location})  \n`;
        const problemName = window.location.pathname.split('/')[2]; // must be true.
        updateReadmeWithDiscussionPost(addition, problemName, readmeFilename, discussionMsg, true);
      }
    }, 1000);
  }
});

/**
 * Calls the GitHub REST API for the configured repo and returns the parsed JSON body.
 * @throws {LeetHubError} with the HTTP status as message when the response is not OK.
 */
async function githubApi(token, hook, path, method = 'GET', body) {
  const res = await fetch(`https://api.github.com/repos/${hook}${path}`, {
    method,
    headers: {
      Authorization: `token ${token}`,
      Accept: 'application/vnd.github.v3+json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    throw new LeetHubError(res.status, { cause: res });
  }
  return res.json();
}

/** Returns the decoded text of a repo file at `ref` (branch or commit SHA), or null if absent. */
async function readRepoText(token, hook, path, ref) {
  try {
    const file = await githubApi(token, hook, `/contents/${path}?ref=${encodeURIComponent(ref)}`);
    return decode(file.content);
  } catch (err) {
    if (err.message === '404') return null;
    throw err;
  }
}

/** Returns the default branch name, creating the first commit (README) if the repo is empty. */
async function ensureBranch(token, hook) {
  const { default_branch: branch } = await githubApi(token, hook, '');
  try {
    await githubApi(token, hook, `/git/ref/heads/${encodeURIComponent(branch)}`);
  } catch (err) {
    // An empty repo has no ref and rejects the Git Data API: seed it via the contents API.
    if (err.message !== '404' && err.message !== '409') throw err;
    await githubApi(token, hook, `/contents/${readmeFilename}`, 'PUT', {
      message: readmeMsg,
      content: encode(defaultRepoReadme),
    });
  }
  return branch;
}

/** Creates a blob for each file ({path, content: base64}) and returns the blob SHAs in order. */
async function createBlobs(token, hook, files) {
  const blobs = await Promise.all(
    files.map(f =>
      githubApi(token, hook, '/git/blobs', 'POST', { content: f.content, encoding: 'base64' })
    )
  );
  return blobs.map(b => b.sha);
}

/** Returns the SHA of the commit `branch` currently points to. */
async function getHead(token, hook, branch) {
  const ref = await githubApi(token, hook, `/git/ref/heads/${encodeURIComponent(branch)}`);
  return ref.object.sha;
}

/**
 * Creates ONE commit on top of `parent` that adds/updates the given files (with blob SHAs) and
 * fast-forwards `branch` to it.
 * @throws {LeetHubError} with message `422` if `branch` no longer points to `parent`.
 */
async function commitTree(token, hook, branch, parent, files, message) {
  const parentCommit = await githubApi(token, hook, `/git/commits/${parent}`);
  const tree = await githubApi(token, hook, '/git/trees', 'POST', {
    base_tree: parentCommit.tree.sha,
    tree: files.map(f => ({ path: f.path, mode: '100644', type: 'blob', sha: f.sha })),
  });
  const commit = await githubApi(token, hook, '/git/commits', 'POST', {
    message,
    tree: tree.sha,
    parents: [parent],
  });
  await githubApi(token, hook, `/git/refs/heads/${encodeURIComponent(branch)}`, 'PATCH', {
    sha: commit.sha,
  });
  console.log('[LeetHubv2]', `Successfully committed ${files.map(f => f.path).join(', ')}`);
}

const MAX_COMMIT_ATTEMPTS = 3;

/**
 * Commits the solution, problem README, optional notes, the repo's topic index and (for a
 * first-time solve) stats.json in ONE commit. Local stats are only saved after it succeeds.
 */
async function commitSolution(submission) {
  const { leethub_token: token, leethub_hook: hook, mode_type } = await api.storage.local.get([
    'leethub_token',
    'leethub_hook',
    'mode_type',
  ]);
  if (!token) throw new LeetHubError('LeethubTokenUndefined');
  if (mode_type !== 'commit') throw new LeetHubError('LeetHubNotAuthorizedByGit');
  if (!hook) throw new LeetHubError('NoRepoDefined');

  const branch = await ensureBranch(token, hook);

  for (let attempt = 1; ; attempt++) {
    try {
      return await tryCommitSolution(token, hook, branch, submission);
    } catch (err) {
      // 422: not a fast-forward, the branch moved while we built the commit. Rebuild from scratch
      // so README.md and stats.json are re-read from the new head instead of overwriting it.
      if (err.message === '422' && attempt < MAX_COMMIT_ATTEMPTS) continue;
      throw err;
    }
  }
}

async function tryCommitSolution(
  token,
  hook,
  branch,
  {
    problemName,
    filename,
    message,
    probStatement,
    notes,
    code,
    topicTags,
    difficulty,
    alreadyCompleted,
  }
) {
  /* Every read below is pinned to this commit, which becomes the new commit's parent */
  const parent = await getHead(token, hook, branch);
  const stats = await getAndInitializeStats(problemName);

  /* Problem files: [path within problem folder, base64 content] */
  const problemFiles = [];
  if (stats.shas[problemName][readmeFilename] === undefined) {
    problemFiles.push([readmeFilename, encode(probStatement)]);
  }
  if (notes != undefined && notes.length > 0) {
    problemFiles.push(['NOTES.md', encode(notes)]);
  }
  problemFiles.push([filename, encode(code)]);

  const files = problemFiles.map(([name, content]) => ({
    path: getPath(problemName, name),
    content,
  }));

  /* Group problem into its relevant topics in the repo README */
  if (topicTags == null) {
    console.log('[LeetHubv2]', new LeetHubError('TopicTagsNotFound'));
  } else {
    let readme = (await readRepoText(token, hook, readmeFilename, parent)) ?? defaultRepoReadme;
    for (let topic of topicTags) {
      readme = appendProblemToReadme(topic.name, readme, hook, problemName);
    }
    files.push({ path: readmeFilename, content: encode(sortTopicsInReadme(readme)) });
  }

  /* Blobs are not commits: SHAs are needed for stats.json, which joins the same commit. */
  const blobShas = await createBlobs(token, hook, files);
  files.forEach((f, i) => (f.sha = blobShas[i]));
  problemFiles.forEach(([name], i) => (stats.shas[problemName][name] = blobShas[i]));

  if (!alreadyCompleted) {
    const diff = getDifficulty(difficulty);
    stats.solved += 1;
    stats.easy += diff === DIFFICULTY.EASY ? 1 : 0;
    stats.medium += diff === DIFFICULTY.MEDIUM ? 1 : 0;
    stats.hard += diff === DIFFICULTY.HARD ? 1 : 0;
    stats.shas[problemName].difficulty = diff.toLowerCase();

    /* Merge in stats pushed from another machine, then persist them with the solution */
    const remote = await readRepoText(token, hook, statsFilename, parent);
    const merged = remote == null ? stats : mergeStats(JSON.parse(remote).leetcode, stats);
    const content = encode(JSON.stringify({ leetcode: merged }));
    const [sha] = await createBlobs(token, hook, [{ content }]);
    files.push({ path: statsFilename, content, sha });
    Object.assign(stats, merged);
  }

  await commitTree(token, hook, branch, parent, files, message);
  await api.storage.local.set({ stats });
}

/** @param {LeetCodeV1 | LeetCodeV2} leetCode */
function loader(leetCode) {
  let iterations = 0;
  const intervalId = setInterval(async () => {
    try {
      const isSuccessfulSubmission = leetCode.getSuccessStateAndUpdate();
      if (!isSuccessfulSubmission) {
        iterations++;
        if (iterations > 9) {
          // poll for max 10 attempts (10 seconds)
          throw new LeetHubError('Could not find successful submission after 10 seconds.');
        }
        return;
      }
      leetCode.startSpinner();

      // If successful, stop polling
      clearInterval(intervalId);

      // For v2, query LeetCode API for submission results
      await leetCode.init();

      const probStats = leetCode.parseStats();
      if (!probStats) {
        throw new LeetHubError('SubmissionStatsNotFound');
      }

      const probStatement = leetCode.parseQuestion();
      if (!probStatement) {
        throw new LeetHubError('ProblemStatementNotFound');
      }

      const problemName = leetCode.getProblemNameSlug();
      const alreadyCompleted = await isCompleted(problemName);
      const language = leetCode.getLanguageExtension();
      if (!language) {
        throw new LeetHubError('LanguageNotFound');
      }
      const filename = problemName + language;

      /* Commit everything for this submission as a single commit */
      await commitSolution({
        problemName,
        filename,
        message: `${problemName} - ${probStats}`,
        probStatement,
        notes: leetCode.getNotesIfAny(),
        code: leetCode.findCode(probStats),
        topicTags: leetCode.submissionData?.question?.topicTags,
        difficulty: leetCode.difficulty,
        alreadyCompleted,
      });

      leetCode.markUploaded();
    } catch (err) {
      leetCode.markUploadFailed();
      clearInterval(intervalId);

      if (!(err instanceof LeetHubError)) {
        console.error('[LeetHubv2]', err);
        return;
      }
    }
  }, 1000);
}

/**
 * Submit by Keyboard Shortcuts (only supported on LeetCode v2)
 * @param {Event} event
 * @returns
 */
function wasSubmittedByKeyboard(event) {
  const isEnterKey = event.key === 'Enter';
  const isMacOS = window.navigator.userAgent.includes('Mac');

  // Adapt to MacOS operating system
  return isEnterKey && ((isMacOS && event.metaKey) || (!isMacOS && event.ctrlKey));
}

/**
 * Get SubmissionID by listening for URL changes to `/submissions/(d+)` format
 * @returns {string} submissionId
 */
async function listenForSubmissionId() {
  const { submissionId } = await api.runtime.sendMessage({
    type: 'LEETCODE_SUBMISSION',
  });
  if (submissionId == null) {
    console.log('[LeetHubv2]', new LeetHubError('SubmissionIdNotFound'));
    return;
  }
  return submissionId;
}

/**
 * @param {Event} event
 * @param {LeetCodeV2} leetCode
 * @returns {void}
 */
async function v2SubmissionHandler(event, leetCode) {
  if (event.type !== 'click' && !wasSubmittedByKeyboard(event)) {
    return;
  }

  const authenticated =
    !isEmptyObject(await api.storage.local.get(['leethub_token'])) &&
    !isEmptyObject(await api.storage.local.get(['leethub_hook']));
  if (!authenticated) {
    throw new LeetHubError('UserNotAuthenticated');
  }

  // is click or is ctrl enter
  const submissionId = await listenForSubmissionId();
  leetCode.submissionId = submissionId;
  loader(leetCode);
  return true;
}

// Use MutationObserver to determine when the submit button elements are loaded
const submitBtnObserver = new MutationObserver(function (_mutations, observer) {
  const v1SubmitBtn = document.querySelector('[data-cy="submit-code-btn"]');
  const v2SubmitBtn = document.querySelector('[data-e2e-locator="console-submit-button"]');
  const textareaList = document.getElementsByTagName('textarea');
  const textarea =
    textareaList.length === 4
      ? textareaList[2]
      : textareaList.length === 2
      ? textareaList[0]
      : textareaList[1];

  if (v1SubmitBtn) {
    observer.disconnect();

    const leetCode = new LeetCodeV1();
    v1SubmitBtn.addEventListener('click', () => loader(leetCode));
    return;
  }

  if (v2SubmitBtn && textarea) {
    observer.disconnect();

    const leetCode = new LeetCodeV2();
    // Mark the button ourselves; LeetCode may set its own onclick, which we must not overwrite
    if (!v2SubmitBtn.dataset.leethubHooked) {
      v2SubmitBtn.dataset.leethubHooked = 'true';
      textarea.addEventListener('keydown', e => v2SubmissionHandler(e, leetCode));
      v2SubmitBtn.addEventListener('click', e => v2SubmissionHandler(e, leetCode));
    }
  }
});

submitBtnObserver.observe(document.body, {
  childList: true,
  subtree: true,
});

/* Sync to local storage */
api.storage.local.get('isSync', data => {
  const keys = [
    'leethub_token',
    'leethub_username',
    'pipe_leethub',
    'stats',
    'leethub_hook',
    'mode_type',
  ];
  if (!data || !data.isSync) {
    keys.forEach(key => {
      api.storage.sync.get(key, data => {
        api.storage.local.set({ [key]: data[key] });
      });
    });
    api.storage.local.set({ isSync: true }, () => {
      console.log('[LeetHubv2]', 'LeetHub Synced to local values');
    });
  } else {
    console.log('[LeetHubv2]', 'LeetHub Local storage already synced!');
  }
});

setupManualSubmitBtn(
  debounce(
    () => {
      const leetCode = new LeetCodeV2();
      // Manual submission event can only fire when we have submissionId. Simply retrieve it.
      const submissionId = window.location.href.match(/leetcode\.com\/.*\/submissions\/(\d+)/)[1];
      leetCode.submissionId = submissionId;
      loader(leetCode);
      return;
    },
    5000,
    true
  )
);

class LeetHubNetworkError extends LeetHubError {
  constructor(response) {
    super(response.statusText);
    this.status = response.status;
  }
}
