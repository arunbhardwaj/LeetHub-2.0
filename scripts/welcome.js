import { getBrowser, parseGitHubUrl } from './leetcode/util.js';

const api = getBrowser();

const option = () => {
  return $('#type').val();
};

const repositoryName = () => {
  return $('#name').val().trim();
};

const fetchRepositories = async token => {
  const repositories = [];
  let page = 1;

  while (true) {
    const response = await fetch(
      `https://api.github.com/user/repos?per_page=100&page=${page}&sort=updated`,
      {
        method: 'GET',
        headers: {
          Authorization: `token ${token}`,
          Accept: 'application/vnd.github.v3+json',
        },
      }
    );

    if (!response.ok) {
      throw new Error(`GitHub API error: ${response.status}`);
    }

    const data = await response.json();

    repositories.push(...data);

    if (data.length < 100) {
      break;
    }

    page++;
  }

  return repositories;
};

const populateRepositoryDropdown = repositories => {
  const select = document.getElementById('repository_select');

  select.replaceChildren(new Option('Select a Repository', ''));

  if (repositories.length === 0) {
    select.replaceChildren(new Option('No repositories found', ''));
    return;
  }

  repositories.forEach(repo => {
    const label = `${repo.full_name}${repo.private ? ' (Private)' : ''}`;

    select.add(new Option(label, repo.full_name));
  });
};

const createRepoDescription =
  'A collection of LeetCode questions to ace the coding interview! - Created using [LeetHub v2](https://github.com/arunbhardwaj/LeetHub-2.0)';

/* Sync's local storage with persistent stats and returns the pulled stats. Currently only syncs when we install, or unlink then relink */
const syncStats = async () => {
  let { leethub_hook, leethub_token, sync_stats, stats } = await api.storage.local.get([
    'leethub_token',
    'leethub_hook',
    'sync_stats',
    'stats',
  ]);

  if (sync_stats === false) {
    console.log('Persistent stats already synced!');
    return;
  }

  const URL = `https://api.github.com/repos/${leethub_hook}/contents/stats.json`;

  let options = {
    method: 'GET',
    headers: {
      Authorization: `token ${leethub_token}`,
      Accept: 'application/vnd.github.v3+json',
    },
  };

  let resp = await fetch(URL, options);
  if (!resp.ok && resp.status == 404) {
    await api.storage.local.set({ sync_stats: false });
    console.log('No stats found; starting fresh');
    return {};
  }
  let data = await resp.json();
  let pStatsJson = decodeURIComponent(escape(atob(data.content)));
  let pStats = await JSON.parse(pStatsJson);

  api.storage.local.set({ stats: pStats.leetcode, sync_stats: false }, () =>
    console.log(`Successfully synced local stats with GitHub stats`)
  );

  // emulate the nested return obj of api.storage.local.get('stats')
  return { stats: pStats.leetcode };
};

const getCreateErrorString = (statusCode, name) => {
  /* Status codes for creating of repo */
  const errorStrings = {
    304: `Error creating ${name} - Unable to modify repository. Try again later!`,
    400: `Error creating ${name} - Bad POST request, make sure you're not overriding any existing scripts`,
    401: `Error creating ${name} - Unauthorized access to repo. Try again later!`,
    403: `Error creating ${name} - Forbidden access to repository. Try again later!`,
    422: `Error creating ${name} - Unprocessable Entity. Repository may have already been created. Try Linking instead (select 2nd option).`,
  };
  return errorStrings[statusCode];
};

const handleRepoCreateError = (statusCode, name) => {
  $('#success').hide();
  $('#error').text(getCreateErrorString(statusCode, name));
  $('#error').show();
};

const createRepo = async (token, name) => {
  const AUTHENTICATION_URL = 'https://api.github.com/user/repos';
  let data = {
    name,
    private: true,
    auto_init: true,
    description: createRepoDescription,
  };

  const options = {
    method: 'POST',
    headers: {
      Authorization: `token ${token}`,
      Accept: 'application/vnd.github.v3+json',
    },
    body: JSON.stringify(data),
  };

  let res = await fetch(AUTHENTICATION_URL, options);
  if (!res.ok) {
    return handleRepoCreateError(res.status, name);
  }
  res = await res.json();

  /* Set Repo Hook, and set mode type to commit */
  api.storage.local.set({
    mode_type: 'commit',
    leethub_hook: res.full_name,
    repo: res.html_url,
    leetcode_destination: {
      branch: res.default_branch,
      folder: '',
    },
  });
  await api.storage.local.remove('stats');
  $('#error').hide();
  $('#success').html(
    `Successfully created <a target="blank" href="${res.html_url}">${name}</a>. Start <a href="http://leetcode.com">LeetCoding</a>!`
  );
  $('#success').show();
  $('#unlink').show();
  /* Show new layout */
  document.getElementById('hook_mode').style.display = 'none';
  document.getElementById('commit_mode').style.display = 'inherit';
};

const getLinkErrorString = (statusCode, name) => {
  /* Status codes for linking repo */
  const errorStrings = {
    301: `Error linking <a target="blank" href="${`https://github.com/${name}`}">${name}</a> to LeetHub. <br> This repository has been moved permenantly. Try creating a new one.`,
    403: `Error linking <a target="blank" href="${`https://github.com/${name}`}">${name}</a> to LeetHub. <br> Forbidden action. Please make sure you have the right access to this repository.`,
    404: `Error linking <a target="blank" href="${`https://github.com/${name}`}">${name}</a> to LeetHub. <br> Resource not found. Make sure you enter the right repository name.`,
  };
  return errorStrings[statusCode];
};
/* Status codes for linking of repo */
const handleLinkRepoError = (statusCode, name) => {
  $('#success').hide();
  $('#error').html(getLinkErrorString(statusCode, name));
  $('#error').show();
  $('#unlink').show();
};

/* Unable to gain access to repo in commit mode. Must switch to hook mode. */
const resetToHookMode = (statusCode, name) => {
  /* Set mode type to hook and Repo Hook to NONE */
  handleLinkRepoError(statusCode, name);
  api.storage.local.set({ mode_type: 'hook', leethub_hook: null }, () => {
    console.log(`Error linking ${name} to LeetHub`);
    console.log('Defaulted repo hook to NONE');
  });

  /* Hide accordingly */
  document.getElementById('hook_mode').style.display = 'inherit';
  document.getElementById('commit_mode').style.display = 'none';
};

const handleLinkRepoSuccess = (htmlUrl, name) => {
  $('#error').hide();
  $('#success').html(
    `Successfully linked <a target="blank" href="${htmlUrl}">${name}</a> to LeetHub. Start <a href="http://leetcode.com">LeetCoding</a> now!`
  );
  $('#success').show();
  $('#unlink').show();
};

const displayStats = stats => {
  /* Get problems solved count */
  $('#p_solved').text(stats?.solved ?? 0);
  $('#p_solved_easy').text(stats?.easy ?? 0);
  $('#p_solved_medium').text(stats?.medium ?? 0);
  $('#p_solved_hard').text(stats?.hard ?? 0);
};

/*
    Method for linking hook with an existing repository
    Steps:
    1. Check if existing repository exists and the user has write access to it.
    2. Link Hook to it (chrome Storage).
*/
const linkRepo = (token, name, destination = null) => {
  const AUTHENTICATION_URL = `https://api.github.com/repos/${name}`;

  const xhr = new XMLHttpRequest();

  xhr.addEventListener('readystatechange', function () {
    if (xhr.readyState !== 4) {
      return;
    }

    if (xhr.status !== 200) {
      resetToHookMode(xhr.status, name);
      return;
    }

    const res = JSON.parse(xhr.responseText);

    // Save repository and destination configuration
    const destinationConfig = {
      branch: destination?.branch || res.default_branch,
      folder: destination?.folder || '',
    };

    api.storage.local.set(
      {
        mode_type: 'commit',
        repo: res.html_url,
        leethub_hook: res.full_name,
        leetcode_destination: destinationConfig,
      },
      () => {
        handleLinkRepoSuccess(res.html_url, name);
        console.log('Successfully set new repo hook');
        /* Hide accordingly */
        document.getElementById('hook_mode').style.display = 'none';
        document.getElementById('commit_mode').style.display = 'inherit';
      }
    );

    /* Get Persistent Stats or Use current stats/Create new stats */
    api.storage.local
      .get('sync_stats')
      .then(data => (data?.sync_stats ? syncStats() : api.storage.local.get('stats')))
      .then(data => displayStats(data?.stats));
  });

  xhr.open('GET', AUTHENTICATION_URL, true);
  xhr.setRequestHeader('Authorization', `token ${token}`);
  xhr.setRequestHeader('Accept', 'application/vnd.github.v3+json');
  xhr.send();
};

/*
    Method for confirming access to the already linked repository on page load.
    Does not re-link the repository or sync stats; displays the locally stored stats.
    `hook` is the linked repository's full name, in the form `{username}/{repoName}`.
*/
const checkRepoAccess = async (token, hook) => {
  const res = await fetch(`https://api.github.com/repos/${hook}`, {
    headers: {
      Authorization: `token ${token}`,
      Accept: 'application/vnd.github.v3+json',
    },
  });
  if (!res.ok) {
    return resetToHookMode(res.status, hook);
  }

  const repo = await res.json();
  if (repo.full_name !== hook) {
    /* Repository was renamed or transferred; GitHub redirected us to it */
    await api.storage.local.set({ repo: repo.html_url, leethub_hook: repo.full_name });
  }

  handleLinkRepoSuccess(repo.html_url, repo.full_name);
  const { stats } = await api.storage.local.get('stats');
  displayStats(stats);
};

const unlinkRepo = () => {
  /* Reset mode type to hook, stats to null */
  api.storage.local.set(
    { mode_type: 'hook', leethub_hook: null, sync_stats: true, stats: null },
    () => {
      console.log(`Unlinked repo`);
      console.log('Cleared local stats');
    }
  );

  /* Hide accordingly */
  document.getElementById('hook_mode').style.display = 'inherit';
  document.getElementById('commit_mode').style.display = 'none';
};

/* Check for value of select tag, Get Started disabled by default */

$('#type').on('change', function () {
  const valueSelected = this.value;

  $('#hook_button').attr('disabled', !valueSelected);

  // Show repository name only when creating a new repository.
  if (valueSelected === 'new') {
    $('#repository_name_field').show();
  } else {
    $('#repository_name_field').hide();
    $('#name').val('');
  }

  // Show repository dropdown and custom URL when linking.
  if (valueSelected === 'link') {
    $('#repository_select_field').show();
    $('#github_url_field').show();

    const select = document.getElementById('repository_select');
    select.replaceChildren(new Option('Loading repositories...', ''));

    api.storage.local.get('leethub_token', async data => {
      const token = data.leethub_token;

      if (!token) {
        select.replaceChildren(new Option('GitHub token not found', ''));
        return;
      }

      try {
        const repositories = await fetchRepositories(token);
        populateRepositoryDropdown(repositories);
      } catch (error) {
        console.error('Failed to fetch GitHub repositories:', error);
        select.replaceChildren(new Option('Failed to load repositories', ''));
        $('#error').text('Unable to fetch repositories. Please try again.').show();
      }
    });
  } else {
    $('#repository_select_field').hide();
    $('#github_url_field').hide();
    $('#github_url').val('');
    $('#repository_select').val('');
  }

  $('#error').hide();
});

// Create repository card
$('#create_repo_card').on('click', () => {
  $('#type').val('new').trigger('change');

  $('.repo-choice-card').removeClass('active');
  $('#create_repo_card').addClass('active');
});

// Link repository card
$('#link_repo_card').on('click', () => {
  $('#type').val('link').trigger('change');

  $('.repo-choice-card').removeClass('active');
  $('#link_repo_card').addClass('active');
});

// Clear repository selection when a custom URL is entered
$('#github_url').on('input', function () {
  if ($(this).val().trim()) {
    $('#repository_select').val('');
  }
});

// Clear custom URL when a repository is selected
$('#repository_select').on('change', function () {
  if ($(this).val()) {
    $('#github_url').val('');
  }
});

$('#hook_button').on('click', () => {
  const selectedOption = option();
  const repoName = repositoryName();
  const selectedRepository = $('#repository_select').val();
  const githubUrl = $('#github_url').val().trim();

  if (!selectedOption) {
    $('#error').text(
      'No option selected - Pick an option from dropdown menu below that best suits you!'
    );
    $('#error').show();
  } else if (selectedOption === 'new' && !repoName) {
    $('#error').text('No repository name added - Enter the name of your repository!');
    $('#name').focus();
    $('#error').show();
  } else if (selectedOption === 'link' && !selectedRepository && !githubUrl) {
    $('#error').text('Select a repository or paste a GitHub URL!');
    $('#error').show();
  } else {
    $('#error').hide();
    $('#success').text('Attempting to create Hook... Please wait.');
    $('#success').show();

    api.storage.local.get('leethub_token', data => {
      const token = data.leethub_token;

      if (token === null || token === undefined) {
        $('#error').text(
          'Authorization error - Grant LeetHub access to your GitHub account to continue (launch extension to proceed)'
        );
        $('#error').show();
        $('#success').hide();
      } else if (selectedOption === 'new') {
        // Existing repository creation workflow.
        createRepo(token, repoName);
      } else {
        // Ensure only one repository selection method is used.
        if (githubUrl && selectedRepository) {
          $('#error').text('Please use either a GitHub URL or select a repository, not both.');
          $('#error').show();
          $('#success').hide();
          return;
        }

        let repository = null;
        let fullRepositoryName = selectedRepository;

        if (githubUrl) {
          repository = parseGitHubUrl(githubUrl);

          if (!repository) {
            $('#error').text('Invalid GitHub URL. Please enter a valid repository or folder URL.');
            $('#error').show();
            $('#success').hide();
            return;
          }

          fullRepositoryName = `${repository.owner}/${repository.repo}`;
        }

        // Link the selected repository or custom URL.
        linkRepo(token, fullRepositoryName, repository);
      }
    });
  }
});

$('#unlink a').on('click', () => {
  unlinkRepo();
  $('#unlink').hide();
  $('#success').text('Successfully unlinked your current git repo. Please create/link a new hook.');
});

/* Detect mode type */
api.storage.local.get('mode_type', data => {
  const mode = data.mode_type;

  if (mode && mode === 'commit') {
    /* Check if still access to repo */
    api.storage.local.get('leethub_token', data2 => {
      const token = data2.leethub_token;
      if (token === null || token === undefined) {
        /* Not authorized yet. */
        $('#error').text(
          'Authorization error - Grant LeetHub access to your GitHub account to continue (click LeetHub extension on the top right to proceed)'
        );
        $('#error').show();
        $('#success').hide();
        /* Hide accordingly */
        document.getElementById('hook_mode').style.display = 'inherit';
        document.getElementById('commit_mode').style.display = 'none';
        return;
      }

      /* Get access to repo */
      api.storage.local.get('leethub_hook', res => {
        const hook = res.leethub_hook;
        if (!hook) {
          /* Not authorized yet. */
          $('#error').text(
            'Improper Authorization error - Grant LeetHub access to your GitHub account to continue (click LeetHub extension on the top right to proceed)'
          );
          $('#error').show();
          $('#success').hide();
          /* Hide accordingly */
          document.getElementById('hook_mode').style.display = 'inherit';
          document.getElementById('commit_mode').style.display = 'none';
          return;
        }

        /* Username exists, at least in storage. Confirm this */
        checkRepoAccess(token, hook);
      });
    });

    document.getElementById('hook_mode').style.display = 'none';
    document.getElementById('commit_mode').style.display = 'inherit';
  } else {
    document.getElementById('hook_mode').style.display = 'inherit';
    document.getElementById('commit_mode').style.display = 'none';
  }
});
